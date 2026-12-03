import type { FavoriteItem, FavoritesResponse } from '@invertir/shared';
import type { FavoritesApi, FavoritesChannel } from './store';

/** Favorito de ejemplo para los tests; `overrides` pisa cualquier campo. */
export function makeFavorite(
  symbol: string,
  overrides: Partial<FavoriteItem> & { price?: number | null } = {},
): FavoriteItem {
  const { price = 100, ...rest } = overrides;
  return {
    instrument: {
      symbol,
      name: `${symbol} Inc.`,
      exchange: 'NASDAQ',
      type: 'stock',
      currency: 'USD',
    },
    label: symbol,
    quote:
      price === null
        ? null
        : {
            symbol,
            price,
            change: 1,
            changePercent: 1,
            volume: 1000,
            previousClose: price - 1,
            dayHigh: price + 1,
            dayLow: price - 2,
            updatedAt: '2026-12-02T15:00:00.000Z',
          },
    sparkline: price === null ? [] : [90, 95, 100],
    intraday: true,
    position: 0,
    addedAt: '2026-12-02T14:00:00.000Z',
    ...rest,
  };
}

/** Respuesta de `GET /favorites` con esos símbolos, en ese orden. */
export function makeFavoritesResponse(
  symbols: readonly string[],
  overrides: Partial<FavoritesResponse> = {},
): FavoritesResponse {
  return {
    items: symbols.map((symbol, position) => makeFavorite(symbol, { position })),
    max: 30,
    quoteIntervalSeconds: 120,
    ...overrides,
  };
}

type Method = 'get' | 'add' | 'remove' | 'reorder';

/**
 * API de favoritos simulada con un "servidor" dentro. Con `hold = true` cada llamada se queda
 * esperando hasta `releaseNext()`, para probar lo que pasa mientras hay una petición en curso.
 * `failNext` hace fallar la siguiente llamada de un método.
 */
export class FakeFavoritesApi implements FavoritesApi {
  /** Favoritos que tiene el servidor, en orden. */
  server: FavoriteItem[];
  max = 30;
  quoteIntervalSeconds: number | null = 120;
  hold = false;
  /** Llamadas recibidas, en orden. */
  readonly calls: Array<{ method: Method; arg?: unknown }> = [];
  /** Número máximo de llamadas que han estado en curso a la vez. */
  maxInflight = 0;

  private inflight = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly failures: Array<{ method: Method; error: unknown }> = [];

  constructor(symbols: readonly string[] = []) {
    this.server = symbols.map((symbol, position) => makeFavorite(symbol, { position }));
  }

  /** Llamadas de un método, con su argumento. */
  callsOf(method: Method): unknown[] {
    return this.calls.filter((call) => call.method === method).map((call) => call.arg);
  }

  /** Nombres de las llamadas en orden (`['add', 'remove']`). */
  get sequence(): Method[] {
    return this.calls.map((call) => call.method);
  }

  get symbols(): string[] {
    return this.server.map((item) => item.instrument.symbol);
  }

  failNext(method: Method, error: unknown): void {
    this.failures.push({ method, error });
  }

  /** Deja terminar la llamada más antigua que está esperando (con `hold`). */
  releaseNext(): void {
    this.waiters.shift()?.();
  }

  /** Llamadas esperando a `releaseNext`. */
  get waiting(): number {
    return this.waiters.length;
  }

  get = (): Promise<FavoritesResponse> => this.track('get', undefined, () => this.response());

  add = (symbol: string): Promise<FavoriteItem> =>
    this.track('add', symbol, () => {
      let item = this.server.find((current) => current.instrument.symbol === symbol);
      if (!item) {
        item = makeFavorite(symbol, { position: this.server.length, price: null });
        this.server.push(item);
      }
      return item;
    });

  remove = (symbol: string): Promise<void> =>
    this.track('remove', symbol, () => {
      this.server = this.server.filter((item) => item.instrument.symbol !== symbol);
    });

  reorder = (symbols: string[]): Promise<FavoritesResponse> =>
    this.track('reorder', symbols, () => {
      this.server = symbols.map((symbol, position) => ({
        ...(this.server.find((item) => item.instrument.symbol === symbol) as FavoriteItem),
        position,
      }));
      return this.response();
    });

  private response(): FavoritesResponse {
    return {
      items: this.server.map((item, position) => ({ ...item, position })),
      max: this.max,
      quoteIntervalSeconds: this.quoteIntervalSeconds,
    };
  }

  private async track<T>(method: Method, arg: unknown, action: () => T): Promise<T> {
    this.calls.push({ method, arg });
    this.inflight += 1;
    this.maxInflight = Math.max(this.maxInflight, this.inflight);
    try {
      if (this.hold) await new Promise<void>((resolve) => this.waiters.push(resolve));
      else await Promise.resolve();
      const index = this.failures.findIndex((failure) => failure.method === method);
      if (index >= 0) throw this.failures.splice(index, 1)[0]?.error;
      return action();
    } finally {
      this.inflight -= 1;
    }
  }
}

/**
 * Canal entre pestañas simulado. `FakeChannel.peers` agrupa los canales abiertos con el mismo
 * nombre: lo que se envía por uno llega a los demás (no a sí mismo), como en `BroadcastChannel`.
 */
export class FakeChannel implements FavoritesChannel {
  readonly sent: unknown[] = [];
  closed = false;
  private handler: (() => void) | null = null;

  constructor(private readonly peers: FakeChannel[] = []) {
    peers.push(this);
  }

  postMessage(message: unknown): void {
    this.sent.push(message);
    for (const peer of this.peers) {
      if (peer !== this && !peer.closed) peer.handler?.();
    }
  }

  listen(handler: () => void): void {
    this.handler = handler;
  }

  close(): void {
    this.closed = true;
    this.handler = null;
  }

  /** Simula el aviso de otra pestaña. */
  receive(): void {
    this.handler?.();
  }
}

/** Deja correr las microtareas pendientes. */
export async function flush(times = 5): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}
