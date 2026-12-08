import { MARKET_DATA_PROVIDER_NAMES, parseTrackedSymbols } from '@invertir/market-data';
import { z } from 'zod';

import { computeTrackedSymbols, type ProviderChoice } from './tracked-symbols';

/**
 * Intervalos por defecto de los sondeos, según el proveedor.
 *
 * Presupuesto del plan gratuito de Twelve Data (8 créditos por minuto y 800 por día; cada símbolo
 * de `/quote` o `/time_series` cuesta 1 crédito). Con la lista por defecto (11 acciones y ETF de
 * EE.UU., EUR/USD y BTC/USD) y los valores de abajo, un día entre semana gasta unos 640 créditos:
 *
 * - `quotes-poll` cada 900 s: 11 símbolos x (26 sondeos de la sesión de 6,5 h + 1 pasada final tras
 *   el cierre) = 297, más los 2 pares (forex y cripto, 24 h) x 96 sondeos = 192. Total: 489.
 * - `intraday-sync` cada 3600 s: 11 x 8 pasadas (7 horas de sesión más la pasada final) = 88, más
 *   2 x 24 = 48. Total: 136.
 * - `daily-sync` de las 22:15 UTC: 13 símbolos = 13 créditos.
 * - `backfill` (una sola vez por símbolo): 26 créditos. Los ETF irlandeses no gastan créditos de
 *   Twelve Data: van por Alpha Vantage (25 peticiones al día; 1 por ETF y día, unas 8).
 *
 * Con el mock no se gasta nada y los intervalos son cortos para ver datos moviéndose.
 */
export const DEFAULT_INTERVALS = {
  mock: { quotePollSeconds: 10, intradaySyncSeconds: 60 },
  real: { quotePollSeconds: 900, intradaySyncSeconds: 3600 },
} as const;

/** Segundos máximos de un intervalo (un día). */
const MAX_INTERVAL_SECONDS = 86_400;

function intervalSeconds() {
  return z.coerce
    .number({ error: 'debe ser un número' })
    .int({ error: 'debe ser un número entero' })
    .min(1, { error: 'debe ser de al menos 1 segundo' })
    .max(MAX_INTERVAL_SECONDS, { error: `debe ser como mucho ${MAX_INTERVAL_SECONDS} segundos` })
    .optional();
}

/** Variables de entorno que necesita el worker. Se validan al arrancar. */
export const envSchema = z.object({
  DATABASE_URL: z.string({ error: 'es obligatoria' }).regex(/^postgres(ql)?:\/\/.+/, {
    error: 'debe ser una URL de PostgreSQL (postgresql://usuario:clave@host:puerto/base)',
  }),
  REDIS_URL: z.string({ error: 'es obligatoria' }).regex(/^rediss?:\/\/.+/, {
    error: 'debe ser una URL de Redis (redis://host:puerto o redis://host:puerto/indice)',
  }),
  MARKET_DATA_PROVIDER: z.preprocess(
    (value) => (typeof value === 'string' ? value.trim().toLowerCase() : value),
    z
      .enum(MARKET_DATA_PROVIDER_NAMES, {
        error: `debe ser uno de: ${MARKET_DATA_PROVIDER_NAMES.join(', ')}`,
      })
      .default('mock'),
  ),
  TRACKED_SYMBOLS: z
    .string()
    .optional()
    .transform((value, ctx) => {
      try {
        return parseTrackedSymbols(value);
      } catch (error) {
        ctx.issues.push({
          code: 'custom',
          message: error instanceof Error ? error.message : 'lista de símbolos inválida',
          input: value,
        });
        return z.NEVER;
      }
    }),
  QUOTE_POLL_INTERVAL_SECONDS: intervalSeconds(),
  INTRADAY_SYNC_INTERVAL_SECONDS: intervalSeconds(),
  TRACK_IRISH_ETFS: z.stringbool({ error: 'debe ser true o false' }).default(true),
  // Fundamentales (Fase 4). Ambas son opcionales y contienen datos personales o secretos: nunca se
  // escriben en los logs. Se recortan los espacios; una vacía equivale a no definida.
  SEC_USER_AGENT: z
    .string()
    .optional()
    .transform((value) => value?.trim() || undefined),
  FINNHUB_API_KEY: z
    .string()
    .optional()
    .transform((value) => value?.trim() || undefined),
});

/** Configuración ya validada y con los valores derivados. */
export interface WorkerConfig {
  databaseUrl: string;
  redisUrl: string;
  marketDataProvider: ProviderChoice;
  /** Símbolos seguidos (pedidos en `TRACKED_SYMBOLS` más los ETF irlandeses, si procede). */
  trackedSymbols: string[];
  trackIrishEtfs: boolean;
  quotePollIntervalSeconds: number;
  intradaySyncIntervalSeconds: number;
  /**
   * Identificación que exige la SEC (nombre y correo de contacto). Contiene un dato personal:
   * NUNCA se escribe en los logs. Sin ella los fundamentales no están disponibles.
   */
  secUserAgent: string | undefined;
  /** Clave de Finnhub (secreta, nunca en los logs). Sin ella se omite la parte de Finnhub. */
  finnhubApiKey: string | undefined;
  /** Avisos de configuración para el log de arranque. */
  warnings: string[];
}

/**
 * Valida y normaliza el entorno. Lanza un error con un mensaje legible si falta algo
 * obligatorio o hay un valor inválido, de modo que el worker no arranque mal configurado.
 *
 * Las variables vacías (`QUOTE_POLL_INTERVAL_SECONDS=`) se tratan como ausentes. Las variables
 * propias de los proveedores (`TWELVE_DATA_API_KEY`...) las valida la fábrica de `market-data`.
 */
export function parseWorkerConfig(env: Readonly<Record<string, string | undefined>>): WorkerConfig {
  const defined = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = envSchema.safeParse(defined);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(raíz)'}: ${issue.message}`)
      .join('\n');
    throw new Error(
      `Configuración de entorno inválida. Revisa el archivo .env de la raíz del monorepo (hay una plantilla en .env.example):\n${problems}`,
    );
  }

  const data = result.data;
  const provider = data.MARKET_DATA_PROVIDER;
  const defaults = provider === 'mock' ? DEFAULT_INTERVALS.mock : DEFAULT_INTERVALS.real;
  const tracked = computeTrackedSymbols(data.TRACKED_SYMBOLS, data.TRACK_IRISH_ETFS, provider);

  return {
    databaseUrl: data.DATABASE_URL,
    redisUrl: data.REDIS_URL,
    marketDataProvider: provider,
    trackedSymbols: tracked.symbols,
    trackIrishEtfs: data.TRACK_IRISH_ETFS,
    quotePollIntervalSeconds: data.QUOTE_POLL_INTERVAL_SECONDS ?? defaults.quotePollSeconds,
    intradaySyncIntervalSeconds:
      data.INTRADAY_SYNC_INTERVAL_SECONDS ?? defaults.intradaySyncSeconds,
    secUserAgent: data.SEC_USER_AGENT,
    finnhubApiKey: data.FINNHUB_API_KEY,
    warnings: tracked.warnings,
  };
}
