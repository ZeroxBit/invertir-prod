/** Nombre de la cola de BullMQ en la que corren todos los jobs del worker. */
export const QUEUE_NAME = 'market-data';

/** Nombres de los jobs (el `name` de cada job de BullMQ). */
export const JOB_NAMES = {
  catalogSync: 'catalog-sync',
  backfill: 'backfill',
  quotesPoll: 'quotes-poll',
  intradaySync: 'intraday-sync',
  dailySync: 'daily-sync',
} as const;

/** Nombre de un job del worker. */
export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES];

/** Ámbito de `daily-sync`: mercados normales (22:15 UTC) o ETF irlandeses (07:00 UTC). */
export type DailySyncScope = 'markets' | 'irish';

/** Datos que lleva un job. */
export interface JobData {
  /** Solo en `daily-sync`. */
  scope?: DailySyncScope;
  /**
   * Solo en `quotes-poll`: consulta únicamente los símbolos sin cotización o con una más antigua
   * que `QUOTE_POLL_INTERVAL_SECONDS`. Es el sondeo puntual del arranque.
   */
  staleOnly?: boolean;
}

/** Clave de Redis con el último latido del worker (ISO 8601). La API la leerá más adelante. */
export const HEARTBEAT_KEY = 'worker:heartbeat';
/** Cada cuánto se escribe el latido. */
export const HEARTBEAT_INTERVAL_MS = 30_000;
/** Vida del latido en Redis: si el worker muere, la clave caduca a los 2 minutos. */
export const HEARTBEAT_TTL_SECONDS = 120;

/** Vida de `quote:<símbolo>` en Redis (2 días). */
export const QUOTE_TTL_SECONDS = 172_800;

/** Filas máximas por sentencia SQL en los upserts masivos. */
export const SQL_BATCH_SIZE = 1000;

/** Velas que se piden en la carga inicial de histórico (máximo del proveedor). */
export const BACKFILL_CANDLE_LIMIT = 5000;
/** Velas diarias que se piden en la sincronización diaria. */
export const DAILY_SYNC_CANDLE_LIMIT = 10;

/** Intentos por job y espera inicial del backoff exponencial (30 s, 60 s...). */
export const JOB_ATTEMPTS = 3;
export const JOB_BACKOFF_DELAY_MS = 30_000;

/** Si el catálogo tiene más de 24 h, se sincroniza al arrancar. */
export const CATALOG_STALE_MS = 24 * 60 * 60 * 1000;
/** Protección: solo se desactivan instrumentos si el catálogo nuevo tiene al menos esta fracción. */
export const CATALOG_MIN_RATIO = 0.5;

/** Tokens de inyección de dependencias. */
export const WORKER_CONFIG = Symbol('WORKER_CONFIG');
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');
export const MARKET_DATA_PROVIDER = Symbol('MARKET_DATA_PROVIDER');
export const JOB_RUNNER = Symbol('JOB_RUNNER');
export const JOB_QUEUE_PORT = Symbol('JOB_QUEUE_PORT');
export const STOP_SIGNAL = Symbol('STOP_SIGNAL');
export const CLOCK = Symbol('CLOCK');
export const INSTRUMENT_STORE = Symbol('INSTRUMENT_STORE');
export const CANDLE_STORE = Symbol('CANDLE_STORE');
export const QUOTE_STORE = Symbol('QUOTE_STORE');
export const FAVORITE_STORE = Symbol('FAVORITE_STORE');
export const TRACKING_STATE = Symbol('TRACKING_STATE');
