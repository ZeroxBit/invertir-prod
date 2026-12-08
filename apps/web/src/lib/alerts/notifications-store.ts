import type { NotificationItem, NotificationsResponse } from '@invertir/shared';
import { isApiError } from '@/lib/api';
import { getNotifications, markNotificationsRead } from './api';

/** Avisos por página (los que enseña la campana y cada "Cargar más" del historial). */
export const NOTIFICATIONS_PAGE_SIZE = 20;

/**
 * Estado de la lista de avisos:
 *
 * - `loading`: primer `GET` en curso;
 * - `ready`: se conoce la lista (aunque una consulta posterior haya fallado: se conserva);
 * - `error`: el primer `GET` falló y no hay datos; se puede reintentar.
 */
export type NotificationsStatus = 'loading' | 'ready' | 'error';

/** Error de la última acción fallida (marcar como leído). El `id` cambia con cada error. */
export interface NotificationsActionError {
  id: number;
  message: string;
}

/** Foto inmutable del estado de los avisos (lo que lee la interfaz). */
export interface NotificationsSnapshot {
  status: NotificationsStatus;
  /** Avisos conocidos, del más reciente al más antiguo, sin repetidos. */
  items: readonly NotificationItem[];
  /** Avisos sin leer en total (no solo los cargados). */
  unreadCount: number;
  /** Cursor de la página siguiente, o `null` si no hay más. */
  nextCursor: string | null;
  loadingMore: boolean;
  /** `true` si la última consulta falló (se siguen viendo los datos anteriores). */
  stale: boolean;
  actionError: NotificationsActionError | null;
}

/** Llamadas a la API que usa el almacén (se sustituyen por unas simuladas en los tests). */
export interface NotificationsApi {
  list(query: { cursor?: string; limit: number }): Promise<NotificationsResponse>;
  markRead(ids?: number[]): Promise<{ unreadCount: number }>;
}

/** Las llamadas reales a la API, siempre sin caché. */
export const defaultNotificationsApi: NotificationsApi = {
  list: ({ cursor, limit }) => getNotifications({ cursor, limit }, { cache: 'no-store' }),
  markRead: (ids) => markNotificationsRead(ids ? { ids } : {}, { cache: 'no-store' }),
};

/** Estado de la conexión en tiempo real, tal como lo ve el almacén. */
export type NotificationsConnectionStatus = 'connecting' | 'online' | 'offline';

/** Lo que el almacén usa del cliente de tiempo real (permite simularlo en los tests). */
export interface NotificationsRealtime {
  /** Avisos que llegan por el WebSocket. */
  subscribeNotifications(listener: (item: NotificationItem) => void): () => void;
  /** Cambios del estado de la conexión. */
  subscribeStatus(listener: () => void): () => void;
  getStatus(): NotificationsConnectionStatus;
}

export interface NotificationsStoreOptions {
  api?: NotificationsApi;
  /** Cliente de tiempo real; sin él solo se actualiza al pedir la lista. */
  realtime?: NotificationsRealtime | null;
  /** Reloj, para los tests. */
  now?: () => number;
}

/** Orden de los avisos: el más reciente primero (a igual instante, el de mayor id). */
function newestFirst(a: NotificationItem, b: NotificationItem): number {
  const byTime = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  if (Number.isFinite(byTime) && byTime !== 0) return byTime;
  return b.id - a.id;
}

/** Mezcla listas de avisos sin repetir ids (gana la primera que lo trae) y las ordena. */
function mergeItems(...lists: Array<readonly NotificationItem[]>): NotificationItem[] {
  const byId = new Map<number, NotificationItem>();
  for (const list of lists) {
    for (const item of list) if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()].sort(newestFirst);
}

/** Mensaje en español de un fallo al marcar como leído. */
function describeFailure(error: unknown): string {
  if (isApiError(error) && error.kind === 'http' && error.body !== null) return error.message;
  return 'No se pudo marcar como leído. Inténtalo de nuevo.';
}

const INITIAL: NotificationsSnapshot = {
  status: 'loading',
  items: [],
  unreadCount: 0,
  nextCursor: null,
  loadingMore: false,
  stale: false,
  actionError: null,
};

/**
 * Almacén de los avisos de alertas del cliente (la campana y el historial). No depende de React.
 *
 * - **Una sola fuente**: los avisos llegan por la API (`GET /notifications`) y por el WebSocket
 *   (`notification`); se mezclan por `id`, así que un aviso que llega por las dos vías no se
 *   duplica ni se cuenta dos veces.
 * - **Contador**: lo da la API (`unreadCount`) y cada aviso nuevo del WebSocket suma uno. Si una
 *   respuesta de la API es más antigua que un aviso ya recibido por el WebSocket (su id es mayor
 *   que todos los de la respuesta), ese aviso se sigue contando.
 * - **Reconexión**: al volver el WebSocket a `online` se vuelve a pedir la lista, por si se perdió
 *   algún aviso mientras estaba caído. Lo mismo hace el proveedor al volver a la pestaña.
 * - **Resistente**: si la API no responde, el estado queda en `error` (sin datos) o `stale` (con
 *   los datos anteriores) y nada se rompe.
 */
export class NotificationsStore {
  private readonly api: NotificationsApi;
  private readonly realtime: NotificationsRealtime | null;
  private readonly now: () => number;

  private snapshot: NotificationsSnapshot = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly arrivalListeners = new Set<(item: NotificationItem) => void>();
  private inFlight: Promise<void> | null = null;
  private again = false;
  /** Páginas cargadas: más de una significa que el usuario pidió "Cargar más". */
  private pagesLoaded = 0;
  private cleanups: Array<() => void> = [];
  private started = 0;
  private lastStatus: NotificationsConnectionStatus = 'connecting';
  private errorCounter = 0;

  constructor(options: NotificationsStoreOptions = {}) {
    this.api = options.api ?? defaultNotificationsApi;
    this.realtime = options.realtime ?? null;
    this.now = options.now ?? Date.now;
  }

  /** Foto actual (el mismo objeto mientras no cambie nada). */
  getSnapshot = (): NotificationsSnapshot => this.snapshot;

  /** Avisa de cada cambio de la foto. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Avisa de cada aviso NUEVO que llega por el WebSocket (uno que no se conocía): para el mensaje
   * en vivo y la notificación del navegador. No se llama con los avisos que trae la API.
   */
  subscribeArrivals = (listener: (item: NotificationItem) => void): (() => void) => {
    this.arrivalListeners.add(listener);
    return () => {
      this.arrivalListeners.delete(listener);
    };
  };

  /** Empieza a escuchar el WebSocket y pide la lista. Cuenta referencias: cada `start` pide su `stop`. */
  start(): void {
    this.started += 1;
    if (this.started > 1) return;
    const realtime = this.realtime;
    if (realtime) {
      this.lastStatus = realtime.getStatus();
      this.cleanups.push(
        realtime.subscribeNotifications((item) => this.receive(item)),
        realtime.subscribeStatus(() => {
          const status = realtime.getStatus();
          const reconnected = status === 'online' && this.lastStatus !== 'online';
          this.lastStatus = status;
          // Al (re)conectar pudo perderse algún aviso: se vuelve a pedir la lista.
          if (reconnected) void this.refetch({ force: true });
        }),
      );
    }
    void this.refetch();
  }

  /** Deja de escuchar (el último `stop` cierra las suscripciones). */
  stop(): void {
    this.started = Math.max(0, this.started - 1);
    if (this.started > 0) return;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  /**
   * Vuelve a pedir la primera página. Si ya hay una consulta en curso no lanza otra: con `force` se
   * repite al terminar esa (por si la respuesta en curso es anterior al motivo de refrescar).
   */
  refetch({ force = false }: { force?: boolean } = {}): Promise<void> {
    if (this.inFlight) {
      if (force) this.again = true;
      return this.inFlight;
    }
    const run = async () => {
      do {
        this.again = false;
        await this.fetchFirstPage();
      } while (this.again);
    };
    const request = run().finally(() => {
      if (this.inFlight === request) this.inFlight = null;
    });
    this.inFlight = request;
    return request;
  }

  /** Pide la página siguiente del historial. */
  async loadMore(): Promise<void> {
    const { nextCursor, loadingMore } = this.snapshot;
    if (!nextCursor || loadingMore) return;
    this.set({ loadingMore: true });
    try {
      const page = await this.api.list({ cursor: nextCursor, limit: NOTIFICATIONS_PAGE_SIZE });
      this.pagesLoaded += 1;
      this.set({
        items: mergeItems(this.snapshot.items, page.items),
        nextCursor: page.nextCursor,
        loadingMore: false,
        stale: false,
      });
    } catch {
      this.set({ loadingMore: false, stale: true });
    }
  }

  /** Marca como leídos los avisos indicados (o todos, sin `ids`). Optimista; si falla, lo deshace. */
  async markRead(ids?: readonly number[]): Promise<void> {
    const before = this.snapshot;
    const targets = ids ? new Set(ids) : null;
    const stamp = new Date(this.now()).toISOString();
    let changed = 0;
    const items = before.items.map((item) => {
      if (item.readAt !== null || (targets && !targets.has(item.id))) return item;
      changed += 1;
      return { ...item, readAt: stamp };
    });
    if (changed === 0 && (targets || before.unreadCount === 0)) return;
    this.set({
      items,
      unreadCount: targets ? Math.max(0, before.unreadCount - changed) : 0,
      actionError: null,
    });
    try {
      const { unreadCount } = await this.api.markRead(ids ? [...ids] : undefined);
      // Un aviso que llegó durante la petición sigue sin leer aunque el servidor aún no lo contara.
      const unreadHere = this.snapshot.items.filter((item) => item.readAt === null).length;
      this.set({ unreadCount: Math.max(unreadCount, unreadHere) });
    } catch (error) {
      this.errorCounter += 1;
      this.set({
        items: this.restoreUnread(before.items),
        unreadCount: before.unreadCount,
        actionError: { id: this.errorCounter, message: describeFailure(error) },
      });
    }
  }

  /** Cierra el mensaje de error de la última acción. */
  dismissError = (): void => {
    if (this.snapshot.actionError) this.set({ actionError: null });
  };

  /** Procesa un aviso recibido por el WebSocket: si ya se conocía, no hace nada. */
  receive(item: NotificationItem): void {
    if (this.snapshot.items.some((known) => known.id === item.id)) return;
    this.set({
      items: mergeItems(this.snapshot.items, [item]),
      unreadCount: this.snapshot.unreadCount + (item.readAt === null ? 1 : 0),
    });
    for (const listener of [...this.arrivalListeners]) listener(item);
  }

  private async fetchFirstPage(): Promise<void> {
    try {
      this.applyFirstPage(await this.api.list({ limit: NOTIFICATIONS_PAGE_SIZE }));
    } catch {
      this.set(this.snapshot.status === 'ready' ? { stale: true } : { status: 'error' });
    }
  }

  /** Mezcla la primera página recibida con lo que ya se sabía. */
  private applyFirstPage(page: NotificationsResponse): void {
    const known = this.snapshot.items;
    const pageIds = new Set(page.items.map((item) => item.id));
    const newest = page.items.reduce((max, item) => Math.max(max, item.id), 0);
    // Avisos del WebSocket más nuevos que esta respuesta: la API aún no los contaba.
    const ahead = known.filter((item) => !pageIds.has(item.id) && item.id > newest);
    // Páginas más antiguas que el usuario ya había cargado: se conservan, con su cursor.
    const older = known.filter((item) => !pageIds.has(item.id) && item.id < newest);
    const keepCursor = this.pagesLoaded > 1 && this.snapshot.nextCursor !== null;
    this.pagesLoaded = Math.max(this.pagesLoaded, 1);
    this.set({
      status: 'ready',
      stale: false,
      items: mergeItems(page.items, ahead, older),
      unreadCount: page.unreadCount + ahead.filter((item) => item.readAt === null).length,
      nextCursor: keepCursor ? this.snapshot.nextCursor : page.nextCursor,
    });
  }

  /** Deshace un "marcar como leído" fallido: vuelve a dejar sin leer lo que `previous` tenía sin leer. */
  private restoreUnread(previous: readonly NotificationItem[]): NotificationItem[] {
    const wasUnread = new Set(previous.filter((item) => item.readAt === null).map((i) => i.id));
    return this.snapshot.items.map((item) =>
      wasUnread.has(item.id) ? { ...item, readAt: null } : item,
    );
  }

  private set(patch: Partial<NotificationsSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of [...this.listeners]) listener();
  }
}
