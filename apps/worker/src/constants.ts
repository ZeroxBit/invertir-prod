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
  /**
   * Solo en `daily-sync` de irlandeses: pide únicamente estos símbolos (el arranque y los símbolos
   * recién seguidos piden los que no tienen cotización de hoy; sin lista, todos los seguidos).
   */
  symbols?: string[];
  /**
   * Solo en `daily-sync` de irlandeses: intenta también los ETF a los que `HistoryRetryGuard` frena
   * tras fallos recientes. Solo la ejecución programada de las 07:00 UTC lo lleva: un ETF que falla
   * se reintenta una vez al día, no en cada arranque (Alpha Vantage da 25 peticiones diarias).
   */
  force?: boolean;
}

/** Clave de Redis con el último latido del worker (ISO 8601). La API la leerá más adelante. */
export const HEARTBEAT_KEY = 'worker:heartbeat';
/** Cada cuánto se escribe el latido. */
export const HEARTBEAT_INTERVAL_MS = 30_000;
/** Vida del latido en Redis: si el worker muere, la clave caduca a los 2 minutos. */
export const HEARTBEAT_TTL_SECONDS = 120;

/** Cuánto espera como máximo el apagado a borrar el latido: con Redis caído no se retrasa. */
export const HEARTBEAT_CLEANUP_TIMEOUT_MS = 1_000;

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
export const REDIS_CHANNELS = Symbol('REDIS_CHANNELS');
export const MARKET_DATA_PROVIDER = Symbol('MARKET_DATA_PROVIDER');
export const JOB_RUNNER = Symbol('JOB_RUNNER');
export const JOB_QUEUE_PORT = Symbol('JOB_QUEUE_PORT');
export const STOP_SIGNAL = Symbol('STOP_SIGNAL');
export const CLOCK = Symbol('CLOCK');
export const INSTRUMENT_STORE = Symbol('INSTRUMENT_STORE');
export const CANDLE_STORE = Symbol('CANDLE_STORE');
export const QUOTE_STORE = Symbol('QUOTE_STORE');
export const FAVORITE_STORE = Symbol('FAVORITE_STORE');
export const PORTFOLIO_STORE = Symbol('PORTFOLIO_STORE');
export const ALERT_STORE = Symbol('ALERT_STORE');
export const ALERT_EVALUATOR = Symbol('ALERT_EVALUATOR');
export const TRACKING_STATE = Symbol('TRACKING_STATE');
export const DAILY_SYNC_MARKER = Symbol('DAILY_SYNC_MARKER');
export const CATALOG_KIND_STORE = Symbol('CATALOG_KIND_STORE');

// ---------------------------------------------------------------------------------------------
// Fundamentales (Fase 4)
// ---------------------------------------------------------------------------------------------

/** Cola de BullMQ de los fundamentales, separada de `market-data`: esa puede quedarse minutos esperando al limitador de créditos. */
export const FUNDAMENTALS_QUEUE = 'fundamentals';

/** Nombres de los jobs de la cola de fundamentales. */
export const FUNDAMENTALS_JOB_NAMES = {
  /** Carga (o recarga) de los fundamentales de UNA acción. */
  load: 'fundamentals-load',
  /** Comprobación diaria de informes nuevos de las acciones seguidas y favoritas. */
  daily: 'fundamentals-daily',
} as const;

/** Por qué se carga una acción: la pidió la API, se recupera un `loading` atascado, informe nuevo, o solo Finnhub. */
export type FundamentalsTrigger = 'request' | 'recovery' | 'daily' | 'finnhub';

/** Datos de un job `fundamentals-load`. */
export interface FundamentalsLoadData {
  symbol: string;
  trigger: FundamentalsTrigger;
}

/** Ejercicios y trimestres que se guardan de cada acción. */
export const FUNDAMENTALS_ANNUAL_LIMIT = 12;
export const FUNDAMENTALS_QUARTER_LIMIT = 24;

/** Un `loading` más viejo que esto se considera atascado y se recupera. */
export const FUNDAMENTALS_STUCK_LOADING_MS = 10 * 60 * 1000;
/** Cada cuánto se recogen las solicitudes pendientes de la BD. */
export const FUNDAMENTALS_PENDING_POLL_MS = 60 * 1000;

/** Tokens de inyección de dependencias de los fundamentales. */
export const SEC_SOURCE = Symbol('SEC_SOURCE');
export const FINNHUB_SOURCE = Symbol('FINNHUB_SOURCE');
export const FUNDAMENTALS_STORE = Symbol('FUNDAMENTALS_STORE');
export const FUNDAMENTALS_QUEUE_PORT = Symbol('FUNDAMENTALS_QUEUE_PORT');
export const FUNDAMENTALS_LOADER = Symbol('FUNDAMENTALS_LOADER');
export const FUNDAMENTALS_DAILY_CHECK = Symbol('FUNDAMENTALS_DAILY_CHECK');

// ---------------------------------------------------------------------------------------------
// Noticias (Fase 6A)
// ---------------------------------------------------------------------------------------------

/** Cola de BullMQ de las noticias: propia, para no esperar ni a la SEC ni al limitador de Twelve Data. */
export const NEWS_QUEUE = 'news';

/** Nombres de los jobs de la cola de noticias. */
export const NEWS_JOB_NAMES = {
  /** Descarga de las categorías generales que estén vencidas. */
  feeds: 'news-feeds',
  /** Descarga de las noticias de UN valor. */
  load: 'news-load',
} as const;

/** Por qué se descargan las noticias de un valor: la pidió la API o se recupera un `loading` atascado. */
export type NewsLoadTrigger = 'request' | 'recovery';

/** Datos de un job `news-load`. */
export interface NewsLoadData {
  symbol: string;
  trigger: NewsLoadTrigger;
}

/** Una categoría general descargada hace menos que esto no se vuelve a pedir (ni en un reinicio ni en un reintento). */
export const NEWS_FEED_FRESH_MS = 9 * 60 * 1000;
/** Espera antes de volver a preguntar a Finnhub tras una lista vacía (a veces es pasajera). */
export const NEWS_EMPTY_RETRY_MS = 2000;
/** Filas máximas por lote al guardar noticias. */
export const NEWS_BATCH_SIZE = 250;
/** Un `loading` más viejo que esto se considera atascado y se recupera (al arrancar, todos). */
export const NEWS_STUCK_LOADING_MS = 3 * 60 * 1000;
/** Cada cuánto se recogen las solicitudes pendientes de la BD. */
export const NEWS_PENDING_POLL_MS = 60 * 1000;

/** Tokens de inyección de dependencias de las noticias. */
export const NEWS_STORE = Symbol('NEWS_STORE');
export const NEWS_SOURCE = Symbol('NEWS_SOURCE');
export const NEWS_QUEUE_PORT = Symbol('NEWS_QUEUE_PORT');
export const NEWS_LOADER = Symbol('NEWS_LOADER');
export const NEWS_FEEDS_RUNNER = Symbol('NEWS_FEEDS_RUNNER');

// ---------------------------------------------------------------------------------------------
// Calendario de resultados (Fase 6B)
// ---------------------------------------------------------------------------------------------

/** Cola de BullMQ del calendario de resultados: propia, para que sus ~11 peticiones no frenen a las noticias. */
export const EARNINGS_CALENDAR_QUEUE = 'earnings-calendar';

/** Nombres de los jobs de la cola del calendario de resultados. */
export const EARNINGS_CALENDAR_JOB_NAMES = {
  /** Descarga de toda la ventana (de hace 21 días a dentro de 91), si está vencida. */
  sync: 'earnings-calendar-sync',
} as const;

/**
 * Un calendario descargado hace menos que esto no se vuelve a pedir (ni en un reinicio ni en un
 * reintento). Es menor que el intervalo de 60 minutos: la pasada programada siempre encuentra el
 * calendario vencido.
 */
export const EARNINGS_CALENDAR_FRESH_MS = 55 * 60 * 1000;
/** Días de cada trozo que se pide a Finnhub (fechas de los dos extremos incluidas). */
export const EARNINGS_CALENDAR_CHUNK_DAYS = 14;
/** Espera antes de volver a preguntar por un trozo vacío que tenía filas guardadas (a veces es pasajero). */
export const EARNINGS_CALENDAR_EMPTY_RETRY_MS = 2000;
/** Filas máximas por lote al guardar el calendario. */
export const EARNINGS_CALENDAR_BATCH_SIZE = 500;

/** Tokens de inyección de dependencias del calendario de resultados. */
export const EARNINGS_CALENDAR_STORE = Symbol('EARNINGS_CALENDAR_STORE');
export const EARNINGS_CALENDAR_SOURCE = Symbol('EARNINGS_CALENDAR_SOURCE');
export const EARNINGS_CALENDAR_QUEUE_PORT = Symbol('EARNINGS_CALENDAR_QUEUE_PORT');
export const EARNINGS_CALENDAR_RUNNER = Symbol('EARNINGS_CALENDAR_RUNNER');
