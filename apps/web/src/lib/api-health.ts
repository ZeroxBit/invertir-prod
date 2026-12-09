import type { HealthStatus, MarketDataKind, WorkerHealth } from '@invertir/shared';
import { cache } from 'react';

/** Estado normalizado de la API, pensado para mostrarlo en la interfaz. */
export type ApiHealthState = 'online' | 'degraded' | 'offline';

/** Resultado de consultar `GET /health`. `health` solo existe si la API respondió con un cuerpo válido. */
export type ApiHealthResult =
  { state: 'online' | 'degraded'; health: HealthStatus } | { state: 'offline'; health: null };

/** Tiempo máximo de espera de la API. El pie de página no debe retrasar el render. */
export const API_HEALTH_TIMEOUT_MS = 2000;

const OFFLINE: ApiHealthResult = { state: 'offline', health: null };

/** Nombre en español de cada servicio del que depende la API. */
const SERVICE_LABELS: Record<keyof HealthStatus['services'], string> = {
  database: 'base de datos',
  redis: 'Redis',
};

function isServiceStatus(value: unknown): boolean {
  return value === 'up' || value === 'down';
}

function isHealthStatus(value: unknown): value is HealthStatus {
  if (typeof value !== 'object' || value === null) return false;
  const { status, services } = value as Partial<HealthStatus>;
  return (
    (status === 'ok' || status === 'degraded') &&
    typeof services === 'object' &&
    services !== null &&
    isServiceStatus(services.database) &&
    isServiceStatus(services.redis)
  );
}

/**
 * Consulta `GET /health` de la API y normaliza la respuesta. Nunca lanza una excepción.
 *
 * - `online`: la API responde 200 con `status: 'ok'`.
 * - `degraded`: la API responde, pero algún servicio (la base de datos o Redis) está caído. La API
 *   contesta 503 con un cuerpo válido, por eso no se trata como un error.
 * - `offline`: sin URL configurada, error de red, tiempo agotado, código HTTP inesperado o
 *   cuerpo que no es un `HealthStatus`.
 *
 * Sin caché: funciona igual en el servidor y en el navegador (es lo que sondea
 * `lib/worker-status`). En el servidor, para no repetir la llamada dentro de una misma petición,
 * se usa {@link getApiHealth}.
 */
export async function fetchApiHealth(): Promise<ApiHealthResult> {
  const baseUrl = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl) return OFFLINE;

  try {
    const response = await fetch(`${baseUrl}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(API_HEALTH_TIMEOUT_MS),
    });

    // Solo 200 y 503 son respuestas legítimas de /health; cualquier otra cosa (404, 502 de un
    // proxy…) significa que no hay una API sana al otro lado.
    if (!response.ok && response.status !== 503) return OFFLINE;

    const body: unknown = await response.json();
    if (!isHealthStatus(body)) return OFFLINE;

    const online = response.ok && body.status === 'ok';
    return { state: online ? 'online' : 'degraded', health: body };
  } catch {
    // Error de red, tiempo agotado o JSON inválido.
    return OFFLINE;
  }
}

/**
 * Consulta `GET /health` (ver {@link fetchApiHealth}). Envuelta en `cache()` de React: el pie de
 * página, la insignia de "Precios simulados" de la cabecera y la de la ficha piden lo mismo en una
 * misma petición de la página y la API recibe una sola llamada.
 */
export const getApiHealth: () => Promise<ApiHealthResult> = cache(fetchApiHealth);

/** Origen de las cotizaciones según la API (`mock`, `real`), o `null` si no se sabe. */
export function marketDataKindOf(result: ApiHealthResult): MarketDataKind | null {
  return result.health?.marketDataKind ?? null;
}

/**
 * Estado del worker según la API. `unknown` si la API no responde, si no trae el campo `worker`
 * (una API anterior) o si trae un valor que no se reconoce: en ninguno de esos casos se puede
 * afirmar que esté apagado.
 */
export function workerStatusOf(result: ApiHealthResult): WorkerHealth['status'] {
  const status: unknown = result.health?.worker?.status;
  return status === 'up' || status === 'down' ? status : 'unknown';
}

/** Texto que se muestra al usuario para cada resultado. */
export function describeApiHealth(result: ApiHealthResult): string {
  switch (result.state) {
    case 'online':
      return 'API en línea';
    case 'degraded': {
      const down = (Object.keys(result.health.services) as (keyof HealthStatus['services'])[])
        .filter((name) => result.health.services[name] === 'down')
        .map((name) => SERVICE_LABELS[name]);
      return down.length > 0 ? `API con problemas (${down.join(', ')})` : 'API con problemas';
    }
    case 'offline':
      return 'API no disponible';
  }
}
