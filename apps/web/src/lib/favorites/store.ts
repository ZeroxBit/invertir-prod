import {
  MAX_FAVORITES,
  normalizeSymbol,
  type FavoriteItem,
  type FavoritesResponse,
  type OverviewItem,
} from '@invertir/shared';
import { addFavorite, getFavorites, isApiError, removeFavorite, reorderFavorites } from '@/lib/api';

/**
 * Estado de la lista de favoritos:
 *
 * - `loading`: todavía no se conoce (primer `GET` en curso). Mientras tanto no se puede marcar.
 * - `ready`: se conoce la lista.
 * - `error`: el primer `GET` falló y no hay datos; se puede reintentar con `refetch`.
 */
export type FavoritesStatus = 'loading' | 'ready' | 'error';

/** Error de la última acción fallida. El `id` cambia con cada error, aunque el texto se repita. */
export interface FavoritesError {
  id: number;
  message: string;
}

/** Foto inmutable del estado de los favoritos (lo que lee la interfaz). */
export interface FavoritesSnapshot {
  status: FavoritesStatus;
  /** Favoritos en el orden de la portada, incluidos los que se acaban de marcar (optimista). */
  items: readonly FavoriteItem[];
  /** Símbolos favoritos en orden. Puede incluir alguno recién marcado del que aún no hay datos. */
  symbols: readonly string[];
  count: number;
  max: number;
  /** Intervalo de sondeo de cotizaciones del worker, en segundos, o `null` si no se conoce. */
  quoteIntervalSeconds: number | null;
  error: FavoritesError | null;
}

/** Llamadas a la API que usa el almacén (se sustituyen por unas simuladas en los tests). */
export interface FavoritesApi {
  get(): Promise<FavoritesResponse>;
  add(symbol: string): Promise<FavoriteItem>;
  remove(symbol: string): Promise<void>;
  reorder(symbols: string[]): Promise<FavoritesResponse>;
}

/** Las llamadas reales a la API, siempre sin caché. */
export const defaultFavoritesApi: FavoritesApi = {
  get: () => getFavorites({ cache: 'no-store' }),
  add: (symbol) => addFavorite(symbol, { cache: 'no-store' }),
  remove: (symbol) => removeFavorite(symbol, { cache: 'no-store' }),
  reorder: (symbols) => reorderFavorites(symbols, { cache: 'no-store' }),
};

/** Lo mínimo que se usa de un `BroadcastChannel` (permite simularlo en los tests). */
export interface FavoritesChannel {
  postMessage(message: unknown): void;
  /** Llama a `handler` cada vez que otra pestaña avisa de un cambio. */
  listen(handler: () => void): void;
  close(): void;
}

/** Nombre del canal con el que las pestañas se avisan de los cambios. */
export const FAVORITES_CHANNEL_NAME = 'invertir-favorites';

/** Mensaje que se envía a las demás pestañas tras guardar un cambio. */
export const FAVORITES_CHANGED_MESSAGE = { type: 'favorites-changed' } as const;

/** Crea el `BroadcastChannel`, o `null` si el navegador no lo tiene (o no se puede usar). */
function createBrowserChannel(): FavoritesChannel | null {
  try {
    if (typeof BroadcastChannel === 'undefined') return null;
    const channel = new BroadcastChannel(FAVORITES_CHANNEL_NAME);
    return {
      postMessage: (message) => channel.postMessage(message),
      listen: (handler) => {
        channel.onmessage = () => handler();
      },
      close: () => channel.close(),
    };
  } catch {
    return null;
  }
}

/** Tiempo mínimo entre dos consultas por recuperar el foco (no por avisos de otra pestaña). */
export const REFETCH_MIN_INTERVAL_MS = 3000;

export interface FavoritesStoreOptions {
  api?: FavoritesApi;
  /** Crea el canal entre pestañas; por defecto un `BroadcastChannel`. */
  createChannel?: () => FavoritesChannel | null;
  /** Reloj, para los tests. */
  now?: () => number;
}

type Step =
  | { kind: 'remove'; symbol: string }
  | { kind: 'add'; symbol: string }
  | { kind: 'reorder'; symbols: string[] };

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** Mensaje en español de un fallo: el de la API si lo dio (400, 404, 409…) o uno genérico. */
export function describeFailure(error: unknown): string {
  if (isApiError(error)) {
    if (error.kind === 'network') {
      return 'No se pudo conectar con la API. El cambio no se guardó en tus favoritos.';
    }
    if (error.kind === 'timeout') {
      return 'La API tardó demasiado en responder. El cambio no se guardó en tus favoritos.';
    }
    if (error.body !== null) return error.message;
  }
  return 'No se pudo actualizar tus favoritos. Inténtalo de nuevo.';
}

/**
 * Almacén de los favoritos del cliente. No depende de React (lo usan los hooks de `provider.tsx`).
 *
 * - **Optimista**: marcar, quitar o mover cambia la lista al instante (`desired`) y se confirma con
 *   la API en segundo plano. La lista confirmada por el servidor es `confirmed`.
 * - **Gana la última intención**: un solo bucle compara lo que se quiere con lo confirmado y envía
 *   el paso que falta (quitar, añadir o reordenar), de uno en uno. Si se pulsa dos veces seguidas,
 *   las peticiones no se pisan y el resultado es lo último que pidió el usuario.
 * - **Reversión**: si un paso falla, se deshace solo ese cambio y se publica un mensaje de error
 *   con el texto de la API ("Has alcanzado el máximo…").
 * - **Varias pestañas**: tras guardar avisa por `BroadcastChannel`, y al recibir un aviso (o al
 *   recuperar el foco la ventana) vuelve a pedir la lista.
 */
export class FavoritesStore {
  private readonly api: FavoritesApi;
  private readonly createChannel: () => FavoritesChannel | null;
  private readonly now: () => number;

  private status: FavoritesStatus = 'loading';
  /** Lista que tiene el servidor. */
  private confirmed: string[] = [];
  /** Lista que quiere el usuario (la que se ve): `confirmed` más los cambios pendientes. */
  private desired: string[] = [];
  /** Datos de los favoritos conocidos (también de los recién marcados, por si hay que revertir). */
  private readonly known = new Map<string, FavoriteItem>();
  private max = MAX_FAVORITES;
  private quoteIntervalSeconds: number | null = null;
  private error: FavoritesError | null = null;
  private errorSequence = 0;

  private running = false;
  private runPromise: Promise<void> = Promise.resolve();
  private fetching = false;
  private fetchPromise: Promise<void> = Promise.resolve();
  private refetchAfterRun = false;
  private lastFetchAt = Number.NEGATIVE_INFINITY;
  private lastSeed: FavoritesResponse | null = null;

  private started = false;
  private channel: FavoritesChannel | null = null;
  private snapshot: FavoritesSnapshot;
  private readonly listeners = new Set<() => void>();

  constructor(options: FavoritesStoreOptions = {}) {
    this.api = options.api ?? defaultFavoritesApi;
    this.createChannel = options.createChannel ?? createBrowserChannel;
    this.now = options.now ?? Date.now;
    this.snapshot = this.buildSnapshot();
  }

  // --- Lectura -----------------------------------------------------------------------------

  getSnapshot = (): FavoritesSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** ¿Está marcado (o a punto de estarlo)? */
  isFavorite(symbol: string): boolean {
    return this.desired.includes(normalizeSymbol(symbol));
  }

  /** ¿Se llegó al máximo? Entonces no se puede marcar otro. */
  isFull(): boolean {
    return this.desired.length >= this.max;
  }

  /** Se resuelve cuando no hay ninguna petición en curso ni pendiente (para los tests). */
  async settled(): Promise<void> {
    while (this.running || this.fetching) {
      await Promise.all([this.runPromise, this.fetchPromise]);
    }
  }

  // --- Ciclo de vida -----------------------------------------------------------------------

  /** Abre el canal entre pestañas y, si aún no hay datos, pide la lista. Solo en el navegador. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.channel = this.createChannel();
    this.channel?.listen(() => {
      void this.refetch({ force: true });
    });
    if (this.status === 'loading') void this.refetch({ force: true });
  }

  /** Cierra el canal entre pestañas. */
  stop(): void {
    this.started = false;
    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // Un canal ya cerrado no importa.
      }
      this.channel = null;
    }
  }

  /**
   * Hidrata la lista con datos del servidor (los de la página). Se puede llamar durante el render:
   * no avisa a los suscriptores en el acto sino en una microtarea. Se ignora si ya se usó esa
   * misma respuesta o si hay cambios locales sin confirmar (no se pisa lo que el usuario acaba de
   * hacer).
   */
  seed(response: FavoritesResponse): void {
    if (this.lastSeed === response) return;
    this.lastSeed = response;
    if (this.running || this.hasPendingChanges()) return;
    this.applyServer(response);
    this.commit({ deferred: true });
  }

  /**
   * Vuelve a pedir la lista al servidor. No hace nada si ya hay una consulta en curso; si hay
   * cambios locales sin confirmar, espera a que terminen. Sin `force` respeta
   * {@link REFETCH_MIN_INTERVAL_MS} desde la última consulta. Un fallo con datos ya cargados se
   * ignora; sin datos deja el estado en `error`.
   */
  refetch({ force = false }: { force?: boolean } = {}): Promise<void> {
    if (this.fetching) return this.fetchPromise;
    if (this.running || this.hasPendingChanges()) {
      this.refetchAfterRun = true;
      return Promise.resolve();
    }
    if (!force && this.now() - this.lastFetchAt < REFETCH_MIN_INTERVAL_MS) {
      return Promise.resolve();
    }
    this.fetching = true;
    if (this.status === 'error') {
      this.status = 'loading';
      this.commit();
    }
    this.fetchPromise = this.fetchList().finally(() => {
      this.fetching = false;
    });
    return this.fetchPromise;
  }

  private async fetchList(): Promise<void> {
    try {
      const response = await this.api.get();
      if (this.running || this.hasPendingChanges()) {
        // Mientras llegaba la respuesta el usuario cambió algo: se vuelve a pedir al terminar.
        this.refetchAfterRun = true;
        return;
      }
      this.applyServer(response);
    } catch {
      if (this.status === 'loading') this.status = 'error';
    }
    this.lastFetchAt = this.now();
    this.commit();
  }

  // --- Acciones del usuario ----------------------------------------------------------------

  /**
   * Marca o quita un favorito al instante. `hint` son los datos del instrumento que ya tiene la
   * pantalla (una fila de la portada, la ficha): permiten mostrarlo en "Mis favoritos" sin esperar
   * a la API. Al marcar con el máximo alcanzado no se hace nada más que avisar. Mientras se carga
   * la lista por primera vez no se puede marcar.
   */
  toggle(symbol: string, hint?: OverviewItem): void {
    if (this.status === 'loading') return;
    const key = normalizeSymbol(symbol);

    if (this.desired.includes(key)) {
      this.desired = this.desired.filter((current) => current !== key);
    } else {
      if (this.isFull()) {
        this.fail(
          `Has alcanzado el máximo de ${this.max} favoritos. Quita alguno para añadir otro.`,
        );
        return;
      }
      if (hint)
        this.remember({ ...hint, position: this.desired.length, addedAt: this.timestamp() });
      this.desired = [...this.desired, key];
    }
    this.commit();
    void this.reconcile();
  }

  /**
   * Mueve un favorito una posición (`-1` sube, `1` baja). Devuelve su nueva posición (desde 1) o
   * `null` si no se puede mover (no existe o ya está en el extremo).
   */
  move(symbol: string, delta: -1 | 1): number | null {
    const key = normalizeSymbol(symbol);
    const from = this.desired.indexOf(key);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= this.desired.length) return null;

    const next = [...this.desired];
    [next[from], next[to]] = [next[to] as string, next[from] as string];
    this.desired = next;
    this.commit();
    void this.reconcile();
    return to + 1;
  }

  /** Cierra el mensaje de error. */
  dismissError = (): void => {
    if (!this.error) return;
    this.error = null;
    this.commit();
  };

  // --- Confirmación con la API -------------------------------------------------------------

  private hasPendingChanges(): boolean {
    return !sameList(this.desired, this.confirmed);
  }

  /** El paso que falta para que el servidor tenga lo que quiere el usuario, o `null`. */
  private nextStep(): Step | null {
    const wanted = new Set(this.desired);
    const stored = new Set(this.confirmed);
    const removed = this.confirmed.find((symbol) => !wanted.has(symbol));
    if (removed) return { kind: 'remove', symbol: removed };
    const added = this.desired.find((symbol) => !stored.has(symbol));
    if (added) return { kind: 'add', symbol: added };
    if (!sameList(this.desired, this.confirmed))
      return { kind: 'reorder', symbols: [...this.desired] };
    return null;
  }

  private reconcile(): Promise<void> {
    if (this.running) return this.runPromise;
    this.running = true;
    this.runPromise = this.run();
    return this.runPromise;
  }

  private async run(): Promise<void> {
    let saved = false;
    try {
      for (let step = this.nextStep(); step; step = this.nextStep()) {
        try {
          await this.perform(step);
          saved = true;
          this.commit();
        } catch (error) {
          this.rollback(step);
          this.fail(describeFailure(error));
        }
      }
    } finally {
      this.running = false;
    }
    if (saved) this.channel?.postMessage(FAVORITES_CHANGED_MESSAGE);
    if (this.refetchAfterRun) {
      this.refetchAfterRun = false;
      void this.refetch({ force: true });
    }
  }

  private async perform(step: Step): Promise<void> {
    switch (step.kind) {
      case 'remove':
        await this.api.remove(step.symbol);
        this.confirmed = this.confirmed.filter((symbol) => symbol !== step.symbol);
        return;
      case 'add': {
        const item = await this.api.add(step.symbol);
        const previous = this.known.get(step.symbol);
        // Si el servidor aún no tiene cotización pero la pantalla sí, se conserva la de la pantalla.
        this.remember({
          ...item,
          quote: item.quote ?? previous?.quote ?? null,
          sparkline: item.sparkline.length > 0 ? item.sparkline : (previous?.sparkline ?? []),
        });
        this.confirmed = [...this.confirmed, step.symbol];
        return;
      }
      case 'reorder': {
        const response = await this.api.reorder(step.symbols);
        this.applyServer(response, { keepDesired: true });
        return;
      }
    }
  }

  /** Deshace el cambio de un paso que falló, sin tocar el resto de lo que se quiere. */
  private rollback(step: Step): void {
    switch (step.kind) {
      case 'add':
        this.desired = this.desired.filter((symbol) => symbol !== step.symbol);
        break;
      case 'remove': {
        if (this.desired.includes(step.symbol)) break;
        const next = [...this.desired];
        next.splice(Math.min(this.confirmed.indexOf(step.symbol), next.length), 0, step.symbol);
        this.desired = next;
        break;
      }
      case 'reorder': {
        const wanted = new Set(this.desired);
        const stored = new Set(this.confirmed);
        this.desired = [
          ...this.confirmed.filter((symbol) => wanted.has(symbol)),
          ...this.desired.filter((symbol) => !stored.has(symbol)),
        ];
        break;
      }
    }
    this.commit();
  }

  private fail(message: string): void {
    this.errorSequence += 1;
    this.error = { id: this.errorSequence, message };
    this.commit();
  }

  // --- Estado ------------------------------------------------------------------------------

  private timestamp(): string {
    return new Date(this.now()).toISOString();
  }

  private remember(item: FavoriteItem): void {
    this.known.set(item.instrument.symbol, item);
  }

  /** Toma la lista del servidor como la confirmada y, salvo `keepDesired`, también como la que se ve. */
  private applyServer(response: FavoritesResponse, { keepDesired = false } = {}): void {
    for (const item of response.items) this.remember(item);
    this.confirmed = response.items.map((item) => item.instrument.symbol);
    if (!keepDesired) this.desired = [...this.confirmed];
    this.max = response.max;
    this.quoteIntervalSeconds = response.quoteIntervalSeconds;
    this.status = 'ready';
    this.lastFetchAt = this.now();
  }

  private buildSnapshot(): FavoritesSnapshot {
    const items = this.desired.flatMap((symbol, index) => {
      const item = this.known.get(symbol);
      return item ? [{ ...item, position: index }] : [];
    });
    return {
      status: this.status,
      items,
      symbols: [...this.desired],
      count: this.desired.length,
      max: this.max,
      quoteIntervalSeconds: this.quoteIntervalSeconds,
      error: this.error,
    };
  }

  private commit({ deferred = false }: { deferred?: boolean } = {}): void {
    this.snapshot = this.buildSnapshot();
    const notify = () => {
      for (const listener of [...this.listeners]) listener();
    };
    if (deferred) queueMicrotask(notify);
    else notify();
  }
}
