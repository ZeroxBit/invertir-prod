/**
 * Canal pub/sub de Redis por el que el worker publica las cotizaciones.
 * Cada mensaje es un `Quote` serializado en JSON.
 */
export const QUOTES_CHANNEL = 'quotes';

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
