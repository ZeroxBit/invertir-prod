import {
  MAX_WS_SUBSCRIPTIONS,
  WS_EVENTS,
  WS_NAMESPACE,
  isValidSymbol,
  normalizeSymbol,
  type NotificationItem,
  type Quote,
  type SubscribePayload,
  type WsErrorPayload,
} from '@invertir/shared';
import { io } from 'socket.io-client';
import { getApiBaseUrl } from '../api/client';
import { isNotificationItem } from './notifications';
import { isQuote, shouldReplaceQuote } from './quotes';

/**
 * Estado de la conexión en tiempo real:
 *
 * - `connecting`: todavía no se sabe (aún no se intentó o es el primer intento);
 * - `online`: conectado y recibiendo cotizaciones;
 * - `offline`: sin conexión; Socket.IO reintenta solo y al volver a conectar se vuelve a suscribir.
 */
export type RealtimeStatus = 'connecting' | 'online' | 'offline';

/** Lo mínimo que se usa de un socket de Socket.IO (permite sustituirlo por uno simulado en tests). */
export interface RealtimeSocket {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  emit(event: string, ...args: unknown[]): unknown;
  disconnect(): unknown;
}

export interface RealtimeClientOptions {
  /** Crea el socket (una sola vez, en la primera suscripción) o `null` si no se puede conectar. */
  createSocket: () => RealtimeSocket | null;
}

/** Vista de las cotizaciones de unos símbolos, lista para `useSyncExternalStore`. */
export interface QuotesView {
  /** Símbolos normalizados y sin repetir que abarca la vista. */
  readonly symbols: readonly string[];
  /** Se suscribe a los símbolos (con conteo de referencias) y avisa de los cambios. */
  subscribe(listener: () => void): () => void;
  /** Cotizaciones recibidas de los símbolos de la vista; el objeto solo cambia si cambia alguna. */
  getSnapshot(): Readonly<Record<string, Quote>>;
}

/** Objeto vacío compartido (estado en el servidor y antes de recibir datos). */
export const NO_QUOTES: Readonly<Record<string, Quote>> = Object.freeze({});

/** Normaliza una lista de símbolos: mayúsculas, sin espacios, sin repetidos y solo los válidos. */
export function normalizeSymbols(symbols: readonly string[]): string[] {
  const result = new Set<string>();
  for (const symbol of symbols) {
    const normalized = normalizeSymbol(symbol);
    if (isValidSymbol(normalized)) result.add(normalized);
  }
  return [...result];
}

function isErrorAck(ack: unknown): ack is WsErrorPayload {
  return typeof ack === 'object' && ack !== null && 'message' in ack;
}

function sameQuotes(
  a: Readonly<Record<string, Quote>>,
  b: Readonly<Record<string, Quote>>,
): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/**
 * Cliente de tiempo real: UNA conexión Socket.IO para toda la web, con las cotizaciones recibidas y
 * los avisos de alertas (`notification`, que el servidor envía a todos sin suscripción previa).
 *
 * - **Perezoso**: no abre el socket hasta la primera suscripción (o hasta que alguien mira el
 *   estado), y nunca en el servidor.
 * - **Conteo de referencias**: cada símbolo se suscribe en el servidor una sola vez aunque varios
 *   componentes lo pidan, y se cancela cuando el último lo suelta. Los cambios hechos en el mismo
 *   instante se agrupan en un solo mensaje (así el doble montaje de React Strict Mode no genera
 *   tráfico).
 * - **Reconexión**: al volver a conectar se suscribe de nuevo a todos los símbolos activos (el
 *   servidor pierde las suscripciones al caerse la conexión).
 * - **Orden**: descarta las cotizaciones más antiguas (`updatedAt`) que la que ya tiene.
 * - **Límite**: el servidor admite {@link MAX_WS_SUBSCRIPTIONS} símbolos por conexión; los que pasen
 *   de ahí no se suscriben hasta que se libere un hueco.
 */
export class RealtimeClient {
  private socket: RealtimeSocket | null = null;
  private status: RealtimeStatus = 'connecting';
  private quotes: Readonly<Record<string, Quote>> = NO_QUOTES;
  private version = 0;
  /** Símbolo → número de componentes que lo piden (el orden de inserción es la prioridad). */
  private readonly refs = new Map<string, number>();
  /** Símbolos a los que el servidor tiene suscrito este socket. */
  private readonly serverSubscribed = new Set<string>();
  private readonly quoteListeners = new Set<() => void>();
  private readonly statusListeners = new Set<() => void>();
  private readonly notificationListeners = new Set<(item: NotificationItem) => void>();
  private syncScheduled = false;

  constructor(private readonly options: RealtimeClientOptions) {}

  /** Estado actual de la conexión. */
  getStatus = (): RealtimeStatus => this.status;

  /** Todas las cotizaciones recibidas; el objeto cambia con cada cotización aceptada. */
  getQuotes = (): Readonly<Record<string, Quote>> => this.quotes;

  /** Avisa de los cambios de estado de la conexión. Abre la conexión si aún no estaba abierta. */
  subscribeStatus = (listener: () => void): (() => void) => {
    this.connect();
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  };

  /**
   * Avisa de cada aviso de alerta (`notification`) que llega por el WebSocket. No hace falta
   * suscribirse a nada en el servidor. Abre la conexión si aún no estaba abierta y devuelve la
   * función que deja de escuchar.
   */
  subscribeNotifications = (listener: (item: NotificationItem) => void): (() => void) => {
    this.connect();
    this.notificationListeners.add(listener);
    return () => {
      this.notificationListeners.delete(listener);
    };
  };

  /** Abre la conexión si todavía no se abrió. Solo se debe llamar desde el navegador. */
  connect(): void {
    if (this.socket) return;
    const socket = this.options.createSocket();
    if (!socket) {
      this.setStatus('offline');
      return;
    }
    this.socket = socket;

    socket.on('connect', () => {
      // El servidor no recuerda las suscripciones de una conexión anterior.
      this.serverSubscribed.clear();
      this.setStatus('online');
      this.sync();
    });
    socket.on('disconnect', () => {
      this.serverSubscribed.clear();
      this.setStatus('offline');
    });
    socket.on('connect_error', () => this.setStatus('offline'));
    socket.on(WS_EVENTS.quote, (quote) => this.ingestQuote(quote));
    socket.on(WS_EVENTS.notification, (item) => this.ingestNotification(item));
    socket.on(WS_EVENTS.error, (error) => {
      console.warn('Tiempo real: el servidor rechazó un mensaje', error);
    });
  }

  /**
   * Pide las cotizaciones de unos símbolos. Devuelve la función que las suelta; cuando nadie más
   * las pide, se cancela la suscripción en el servidor. Los símbolos inválidos se ignoran.
   */
  acquire(symbols: readonly string[]): () => void {
    const list = normalizeSymbols(symbols);
    for (const symbol of list) {
      this.refs.set(symbol, (this.refs.get(symbol) ?? 0) + 1);
    }
    this.connect();
    this.scheduleSync();

    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const symbol of list) {
        const count = (this.refs.get(symbol) ?? 0) - 1;
        if (count > 0) this.refs.set(symbol, count);
        else this.refs.delete(symbol);
      }
      this.scheduleSync();
    };
  }

  /** Crea la vista de las cotizaciones de unos símbolos (ver {@link QuotesView}). */
  createView(symbols: readonly string[]): QuotesView {
    const list = normalizeSymbols(symbols);
    let cachedVersion = -1;
    let cached: Readonly<Record<string, Quote>> = NO_QUOTES;

    return {
      symbols: list,
      subscribe: (listener) => {
        const release = this.acquire(list);
        this.quoteListeners.add(listener);
        return () => {
          this.quoteListeners.delete(listener);
          release();
        };
      },
      getSnapshot: () => {
        if (cachedVersion === this.version) return cached;
        cachedVersion = this.version;
        const next: Record<string, Quote> = {};
        for (const symbol of list) {
          const quote = this.quotes[symbol];
          if (quote) next[symbol] = quote;
        }
        // Solo se estrena un objeto nuevo si cambió alguna de las cotizaciones de la vista.
        if (!sameQuotes(cached, next)) cached = next;
        return cached;
      },
    };
  }

  /** Procesa una cotización recibida; ignora las inválidas y las más antiguas que la guardada. */
  ingestQuote(value: unknown): void {
    if (!isQuote(value)) return;
    if (!shouldReplaceQuote(this.quotes[value.symbol], value)) return;
    this.quotes = { ...this.quotes, [value.symbol]: value };
    this.version += 1;
    for (const listener of [...this.quoteListeners]) listener();
  }

  /** Procesa un aviso recibido y lo reparte a los oyentes; ignora lo que no tiene su forma. */
  ingestNotification(value: unknown): void {
    if (!isNotificationItem(value)) return;
    for (const listener of [...this.notificationListeners]) listener(value);
  }

  /** Cierra la conexión y olvida suscripciones y cotizaciones (para tests y limpieza). */
  dispose(): void {
    this.socket?.disconnect();
    this.socket = null;
    this.refs.clear();
    this.serverSubscribed.clear();
    this.quotes = NO_QUOTES;
    this.version += 1;
    this.status = 'connecting';
    this.quoteListeners.clear();
    this.statusListeners.clear();
    this.notificationListeners.clear();
  }

  private setStatus(status: RealtimeStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of [...this.statusListeners]) listener();
  }

  private scheduleSync(): void {
    if (this.syncScheduled) return;
    this.syncScheduled = true;
    queueMicrotask(() => {
      this.syncScheduled = false;
      this.sync();
    });
  }

  /** Iguala las suscripciones del servidor con las que piden los componentes. */
  private sync(): void {
    const socket = this.socket;
    if (!socket || this.status !== 'online') return;

    const wanted = [...this.refs.keys()].slice(0, MAX_WS_SUBSCRIPTIONS);
    const wantedSet = new Set(wanted);
    const toRemove = [...this.serverSubscribed].filter((symbol) => !wantedSet.has(symbol));
    const toAdd = wanted.filter((symbol) => !this.serverSubscribed.has(symbol));

    if (toRemove.length > 0) {
      for (const symbol of toRemove) this.serverSubscribed.delete(symbol);
      const payload: SubscribePayload = { symbols: toRemove };
      socket.emit(WS_EVENTS.unsubscribe, payload);
    }
    if (toAdd.length > 0) {
      for (const symbol of toAdd) this.serverSubscribed.add(symbol);
      const payload: SubscribePayload = { symbols: toAdd };
      socket.emit(WS_EVENTS.subscribe, payload, (ack: unknown) => {
        if (!isErrorAck(ack)) return;
        console.warn('Tiempo real: no se pudo suscribir', ack.message);
        // Quedan sin suscribir: el próximo ajuste lo reintentará.
        for (const symbol of toAdd) this.serverSubscribed.delete(symbol);
      });
    }
  }
}

/** Crea el socket real: namespace `/realtime` en el mismo origen que la API. */
function createSocket(): RealtimeSocket | null {
  const base = getApiBaseUrl();
  if (!base) return null;
  return io(`${base}${WS_NAMESPACE}`, {
    transports: ['websocket'],
    reconnectionDelayMax: 10_000,
  });
}

let singleton: RealtimeClient | null = null;

/** El cliente de tiempo real único de la página. No abre ninguna conexión hasta que se usa. */
export function getRealtimeClient(): RealtimeClient {
  singleton ??= new RealtimeClient({ createSocket });
  return singleton;
}

/**
 * Sustituye (o, con `null`, reinicia) el cliente único. Solo para tests: cierra el anterior.
 */
export function setRealtimeClient(client: RealtimeClient | null): void {
  if (singleton && singleton !== client) singleton.dispose();
  singleton = client;
}
