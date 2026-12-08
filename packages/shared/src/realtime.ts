/**
 * Canal pub/sub de Redis por el que el worker publica las cotizaciones.
 * Cada mensaje es un `Quote` serializado en JSON.
 */
export const QUOTES_CHANNEL = 'quotes';

/**
 * Canal pub/sub de Redis por el que la API avisa al worker de que cambió algo que afecta a los
 * instrumentos que hay que seguir (operaciones del portafolio o alertas). Cada mensaje es un
 * {@link TrackingEvent} en JSON. La BD es la fuente de verdad: el aviso solo hace que el worker la
 * vuelva a leer sin esperar.
 */
export const TRACKING_CHANNEL = 'tracking';

/** Qué cambió: las operaciones del portafolio (`portfolio`) o las alertas (`alerts`). */
export type TrackingReason = 'portfolio' | 'alerts';

/** Mensaje que la API publica en {@link TRACKING_CHANNEL}. */
export interface TrackingEvent {
  /** Qué cambió. */
  reason: TrackingReason;
  /** Momento del cambio, en formato ISO 8601. */
  at: string;
}

/**
 * Canal pub/sub de Redis por el que el worker publica los avisos de alertas disparadas. Cada
 * mensaje es un `NotificationItem` (ver `alerts.ts`) en JSON; la API lo reenvía por WebSocket
 * (`WS_EVENTS.notification`).
 */
export const NOTIFICATIONS_CHANNEL = 'notifications';

/**
 * Nombre real de un canal pub/sub de Redis para la base de datos `db` de la conexión. El pub/sub NO
 * distingue índices de base de datos: un `PUBLISH quotes` en el índice 1 lo recibe quien escuche
 * `quotes` en el 0. Para que desarrollo (índice 0), el worker y la API de los tests (1 y 2) no se
 * mezclen, cada índice distinto de 0 usa su propio sufijo: `quotes` pasa a `quotes:db2`. El índice 0
 * (o sin indicar) conserva el nombre de siempre.
 *
 * @param channel Nombre base del canal (`QUOTES_CHANNEL`, `TRACKING_CHANNEL`...).
 * @param db Índice de base de datos de la conexión de Redis (`options.db` de ioredis).
 * @throws {RangeError} Si `db` no es un entero no negativo.
 *
 * @example
 * channelForDb(QUOTES_CHANNEL, undefined); // 'quotes'
 * channelForDb(QUOTES_CHANNEL, 0); // 'quotes'
 * channelForDb(QUOTES_CHANNEL, 2); // 'quotes:db2'
 */
export function channelForDb(channel: string, db: number | undefined): string {
  if (db === undefined || db === 0) return channel;
  if (!Number.isInteger(db) || db < 0) {
    throw new RangeError(`channelForDb: el índice de base de datos no es válido (${String(db)})`);
  }
  return `${channel}:db${db}`;
}

/** Clave de Redis donde se guarda la última cotización (`Quote` en JSON) de un símbolo. */
export function quoteCacheKey(symbol: string): string {
  return `quote:${symbol}`;
}

/** Namespace del gateway WebSocket de tiempo real. */
export const WS_NAMESPACE = '/realtime';

/** Nombres de los eventos del WebSocket. */
export const WS_EVENTS = {
  /** Cliente → servidor: suscribirse a las cotizaciones de unos símbolos (`SubscribePayload`). */
  subscribe: 'subscribe',
  /** Cliente → servidor: cancelar la suscripción a unos símbolos (`SubscribePayload`). */
  unsubscribe: 'unsubscribe',
  /** Servidor → cliente: nueva cotización de un símbolo suscrito (`Quote`). */
  quote: 'quote',
  /**
   * Servidor → TODOS los clientes conectados (no hace falta suscribirse; no hay usuarios): una alerta
   * se disparó (`NotificationItem`).
   */
  notification: 'notification',
  /** Servidor → cliente: error al procesar un mensaje (`WsErrorPayload`). */
  error: 'error',
} as const;

/** Carga de los eventos `subscribe` y `unsubscribe`. */
export interface SubscribePayload {
  /** Símbolos normalizados a suscribir o desuscribir. */
  symbols: string[];
}

/** Carga del evento `error`. */
export interface WsErrorPayload {
  /** Descripción del error. */
  message: string;
}

/** Sala del WebSocket que agrupa a los clientes suscritos a las cotizaciones de un símbolo. */
export function quoteRoom(symbol: string): string {
  return `quote:${symbol}`;
}

/** Número máximo de símbolos a los que puede estar suscrito un mismo cliente WebSocket. */
export const MAX_WS_SUBSCRIPTIONS = 50;
