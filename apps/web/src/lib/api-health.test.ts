import type { HealthStatus } from '@invertir/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  describeApiHealth,
  fetchApiHealth,
  getApiHealth,
  marketDataKindOf,
  workerStatusOf,
} from './api-health';

const okBody: HealthStatus = {
  status: 'ok',
  timestamp: '2026-11-30T21:00:00.000Z',
  uptimeSeconds: 42,
  services: { database: 'up', redis: 'up' },
};

const degradedBody: HealthStatus = {
  ...okBody,
  status: 'degraded',
  services: { database: 'down', redis: 'up' },
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('getApiHealth', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('devuelve online cuando la API responde 200 con status ok', async () => {
    fetchMock.mockResolvedValue(jsonResponse(okBody, 200));

    await expect(getApiHealth()).resolves.toEqual({ state: 'online', health: okBody });
  });

  it('devuelve degraded cuando la API responde 503 con un cuerpo degradado', async () => {
    fetchMock.mockResolvedValue(jsonResponse(degradedBody, 503));

    await expect(getApiHealth()).resolves.toEqual({ state: 'degraded', health: degradedBody });
  });

  it('devuelve offline ante un error de red', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expect(getApiHealth()).resolves.toEqual({ state: 'offline', health: null });
  });

  it('devuelve offline cuando se agota el tiempo de espera', async () => {
    fetchMock.mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'));

    await expect(getApiHealth()).resolves.toEqual({ state: 'offline', health: null });
  });

  it('devuelve offline cuando el cuerpo no es JSON válido', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 200 }));

    await expect(getApiHealth()).resolves.toEqual({ state: 'offline', health: null });
  });

  it('devuelve offline cuando el JSON no tiene la forma de HealthStatus', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ hello: 'world' }, 200));

    await expect(getApiHealth()).resolves.toEqual({ state: 'offline', health: null });
  });

  it('devuelve degraded cuando solo Redis está caído', async () => {
    const redisDown: HealthStatus = {
      ...okBody,
      status: 'degraded',
      services: { database: 'up', redis: 'down' },
    };
    fetchMock.mockResolvedValue(jsonResponse(redisDown, 503));

    await expect(getApiHealth()).resolves.toEqual({ state: 'degraded', health: redisDown });
  });

  it('devuelve offline si falta el estado de Redis (cuerpo de una versión antigua de la API)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ...okBody, services: { database: 'up' } }, 200));

    await expect(getApiHealth()).resolves.toEqual({ state: 'offline', health: null });
  });

  it('devuelve offline si el estado de un servicio no es up ni down', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ ...okBody, services: { database: 'up', redis: 'slow' } }, 200),
    );

    await expect(getApiHealth()).resolves.toEqual({ state: 'offline', health: null });
  });

  it('devuelve offline ante un código HTTP inesperado', async () => {
    fetchMock.mockResolvedValue(jsonResponse(okBody, 502));

    await expect(getApiHealth()).resolves.toEqual({ state: 'offline', health: null });
  });

  it('devuelve offline si no hay URL de la API configurada', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');

    await expect(getApiHealth()).resolves.toEqual({ state: 'offline', health: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pide /health sin caché y con un límite de tiempo', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test/');
    fetchMock.mockResolvedValue(jsonResponse(okBody, 200));

    await getApiHealth();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('http://api.test/health');
    expect(init?.cache).toBe('no-store');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('describeApiHealth', () => {
  it('describe cada estado en español', () => {
    expect(describeApiHealth({ state: 'online', health: okBody })).toBe('API en línea');
    expect(describeApiHealth({ state: 'degraded', health: degradedBody })).toBe(
      'API con problemas (base de datos)',
    );
    expect(describeApiHealth({ state: 'offline', health: null })).toBe('API no disponible');
  });

  it('nombra Redis, y todos los servicios caídos, en el texto', () => {
    const redisDown: HealthStatus = {
      ...okBody,
      status: 'degraded',
      services: { database: 'up', redis: 'down' },
    };
    const bothDown: HealthStatus = {
      ...okBody,
      status: 'degraded',
      services: { database: 'down', redis: 'down' },
    };

    expect(describeApiHealth({ state: 'degraded', health: redisDown })).toBe(
      'API con problemas (Redis)',
    );
    expect(describeApiHealth({ state: 'degraded', health: bothDown })).toBe(
      'API con problemas (base de datos, Redis)',
    );
  });
});

describe('marketDataKindOf', () => {
  const online = (marketDataKind?: 'mock' | 'real' | null) => ({
    state: 'online' as const,
    health: { ...okBody, ...(marketDataKind === undefined ? {} : { marketDataKind }) },
  });

  it('devuelve el origen de las cotizaciones que dice la API', () => {
    expect(marketDataKindOf(online('mock'))).toBe('mock');
    expect(marketDataKindOf(online('real'))).toBe('real');
  });

  it('es null si la API no lo dice (versión antigua) o lo da como null', () => {
    expect(marketDataKindOf(online())).toBeNull();
    expect(marketDataKindOf(online(null))).toBeNull();
  });

  it('es null con la API caída', () => {
    expect(marketDataKindOf({ state: 'offline', health: null })).toBeNull();
  });

  it('también se lee con la API degradada', () => {
    expect(
      marketDataKindOf({ state: 'degraded', health: { ...degradedBody, marketDataKind: 'mock' } }),
    ).toBe('mock');
  });
});

describe('getApiHealth: marketDataKind', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('conserva marketDataKind del cuerpo de /health', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ...okBody, marketDataKind: 'mock' }, 200));

    const result = await getApiHealth();

    expect(marketDataKindOf(result)).toBe('mock');
  });

  it('un cuerpo sin marketDataKind sigue siendo válido', async () => {
    fetchMock.mockResolvedValue(jsonResponse(okBody, 200));

    expect(marketDataKindOf(await getApiHealth())).toBeNull();
  });
});

describe('workerStatusOf', () => {
  const withWorker = (worker: unknown) => ({
    state: 'online' as const,
    health: { ...okBody, worker } as HealthStatus,
  });

  it('devuelve el estado del worker que dice la API', () => {
    expect(
      workerStatusOf(withWorker({ status: 'up', lastHeartbeat: '2026-12-09T15:00:00Z' })),
    ).toBe('up');
    expect(workerStatusOf(withWorker({ status: 'down', lastHeartbeat: null }))).toBe('down');
    expect(workerStatusOf(withWorker({ status: 'unknown', lastHeartbeat: null }))).toBe('unknown');
  });

  it('es unknown si la API no trae el campo (versión antigua) o trae algo que no se reconoce', () => {
    expect(workerStatusOf({ state: 'online', health: okBody })).toBe('unknown');
    expect(workerStatusOf(withWorker({ status: 'sleeping', lastHeartbeat: null }))).toBe('unknown');
    expect(workerStatusOf(withWorker('down'))).toBe('unknown');
    expect(workerStatusOf(withWorker(null))).toBe('unknown');
  });

  it('es unknown con la API caída', () => {
    expect(workerStatusOf({ state: 'offline', health: null })).toBe('unknown');
  });

  it('también se lee con la API degradada: el worker no cuenta para el estado global', () => {
    const worker = { status: 'down', lastHeartbeat: null } as const;
    expect(workerStatusOf({ state: 'degraded', health: { ...degradedBody, worker } })).toBe('down');
  });
});

describe('fetchApiHealth: worker', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('conserva el campo worker de /health y no lo exige', async () => {
    const worker = { status: 'down', lastHeartbeat: null } as const;
    fetchMock.mockResolvedValueOnce(jsonResponse({ ...okBody, worker }, 200));
    const withField = await fetchApiHealth();
    expect(withField).toEqual({ state: 'online', health: { ...okBody, worker } });
    expect(workerStatusOf(withField)).toBe('down');

    fetchMock.mockResolvedValueOnce(jsonResponse(okBody, 200));
    expect(workerStatusOf(await fetchApiHealth())).toBe('unknown');
  });

  it('no repite la consulta de una llamada a otra (sin caché de React)', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(okBody, 200)));

    await fetchApiHealth();
    await fetchApiHealth();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
