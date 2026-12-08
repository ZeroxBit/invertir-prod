import type { NotificationItem } from '@invertir/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import {
  NotificationsStore,
  type NotificationsApi,
  type NotificationsConnectionStatus,
  type NotificationsRealtime,
} from './notifications-store';
import { makeNotification, makeNotificationsResponse } from './test-utils';

/** Tiempo real simulado: reparte avisos y cambios de estado a mano. */
class FakeRealtime implements NotificationsRealtime {
  status: NotificationsConnectionStatus = 'connecting';
  private readonly items = new Set<(item: NotificationItem) => void>();
  private readonly statuses = new Set<() => void>();

  subscribeNotifications = (listener: (item: NotificationItem) => void) => {
    this.items.add(listener);
    return () => void this.items.delete(listener);
  };

  subscribeStatus = (listener: () => void) => {
    this.statuses.add(listener);
    return () => void this.statuses.delete(listener);
  };

  getStatus = () => this.status;

  get listenerCount(): number {
    return this.items.size + this.statuses.size;
  }

  push(item: NotificationItem): void {
    for (const listener of [...this.items]) listener(item);
  }

  setStatus(status: NotificationsConnectionStatus): void {
    this.status = status;
    for (const listener of [...this.statuses]) listener();
  }
}

/** Fecha de creación creciente con el id, como en la API (id autoincremental). */
function note(id: number, overrides: Partial<NotificationItem> = {}): NotificationItem {
  return makeNotification(id, {
    createdAt: new Date(Date.UTC(2026, 11, 2, 15, id)).toISOString(),
    ...overrides,
  });
}

function setup(first: NotificationItem[] = [], extra: Partial<NotificationsApi> = {}) {
  const realtime = new FakeRealtime();
  const list = vi.fn<NotificationsApi['list']>(async () => makeNotificationsResponse(first));
  const markRead = vi.fn<NotificationsApi['markRead']>(async () => ({ unreadCount: 0 }));
  const store = new NotificationsStore({
    api: { list, markRead, ...extra },
    realtime,
    now: () => Date.UTC(2026, 11, 3),
  });
  return { store, realtime, list, markRead };
}

const ids = (store: NotificationsStore) => store.getSnapshot().items.map((item) => item.id);

describe('carga inicial', () => {
  it('pide la primera página, deja los avisos del más reciente al más antiguo y cuenta los no leídos', async () => {
    const { store, list } = setup([note(1), note(3), note(2, { readAt: '2026-12-02T16:00:00Z' })]);

    expect(store.getSnapshot().status).toBe('loading');
    store.start();
    await store.refetch();

    expect(list).toHaveBeenCalledWith({ limit: 20 });
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', unreadCount: 2, stale: false });
    expect(ids(store)).toEqual([3, 2, 1]);
  });

  it('con la API caída queda en "error" sin romperse y se recupera al reintentar', async () => {
    const { store, list } = setup([note(1)]);
    list.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));

    store.start();
    await store.refetch();
    expect(store.getSnapshot()).toMatchObject({ status: 'error', items: [], unreadCount: 0 });

    await store.refetch();
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', unreadCount: 1 });
  });

  it('un doble montaje (Strict Mode) no duplica ni la consulta ni las suscripciones', async () => {
    const { store, realtime, list } = setup([note(1)]);

    store.start();
    store.stop();
    store.start();
    await store.refetch();

    expect(list).toHaveBeenCalledTimes(1);
    expect(realtime.listenerCount).toBe(2);
  });

  it('al soltar la última referencia deja de escuchar el WebSocket', () => {
    const { store, realtime } = setup();

    store.start();
    store.start();
    store.stop();
    expect(realtime.listenerCount).toBe(2);
    store.stop();

    expect(realtime.listenerCount).toBe(0);
  });
});

describe('avisos en vivo', () => {
  it('un aviso nuevo aparece arriba, suma uno al contador y se anuncia una vez', async () => {
    const { store, realtime } = setup([note(1)]);
    const arrivals = vi.fn();
    store.subscribeArrivals(arrivals);
    store.start();
    await store.refetch();

    realtime.push(note(2));

    expect(ids(store)).toEqual([2, 1]);
    expect(store.getSnapshot().unreadCount).toBe(2);
    expect(arrivals).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 2 }));
  });

  it('el mismo id recibido otra vez no se duplica ni se cuenta ni se vuelve a anunciar', async () => {
    const { store, realtime } = setup([note(1)]);
    const arrivals = vi.fn();
    store.subscribeArrivals(arrivals);
    store.start();
    await store.refetch();

    realtime.push(note(2));
    realtime.push(note(2));
    realtime.push(note(1));

    expect(ids(store)).toEqual([2, 1]);
    expect(store.getSnapshot().unreadCount).toBe(2);
    expect(arrivals).toHaveBeenCalledTimes(1);
  });

  it('si la API trae después el aviso que ya llegó por el WebSocket, no se duplica ni se cuenta dos veces', async () => {
    const { store, realtime, list } = setup([note(1)]);
    store.start();
    await store.refetch();
    realtime.push(note(2));

    list.mockResolvedValueOnce(makeNotificationsResponse([note(2), note(1)]));
    await store.refetch();

    expect(ids(store)).toEqual([2, 1]);
    expect(store.getSnapshot().unreadCount).toBe(2);
  });

  it('una respuesta de la API anterior a un aviso del WebSocket no se lo lleva por delante', async () => {
    const { store, realtime, list } = setup([note(1)]);
    store.start();
    await store.refetch();

    // La API responde con lo que sabía ANTES de que se disparara el 2.
    let answer!: (value: ReturnType<typeof makeNotificationsResponse>) => void;
    list.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const pending = store.refetch();
    realtime.push(note(2));
    answer(makeNotificationsResponse([note(1)]));
    await pending;

    expect(ids(store)).toEqual([2, 1]);
    expect(store.getSnapshot().unreadCount).toBe(2);
  });

  it('un aviso que llega con la lista aún cargando se conserva cuando llega la lista', async () => {
    const { store, realtime } = setup([note(1)]);
    store.start();
    realtime.push(note(2));
    await store.refetch();

    expect(ids(store)).toEqual([2, 1]);
    expect(store.getSnapshot().unreadCount).toBe(2);
  });
});

describe('reconexión y refresco', () => {
  it('al volver el WebSocket a online se vuelve a pedir la lista y aparece lo que se perdió', async () => {
    const { store, realtime, list } = setup([note(1)]);
    realtime.status = 'online';
    store.start();
    await store.refetch();
    realtime.setStatus('offline');
    expect(list).toHaveBeenCalledTimes(1);

    list.mockResolvedValueOnce(makeNotificationsResponse([note(3), note(2), note(1)]));
    realtime.setStatus('online');
    await store.refetch();

    expect(list).toHaveBeenCalledTimes(2);
    expect(ids(store)).toEqual([3, 2, 1]);
    expect(store.getSnapshot().unreadCount).toBe(3);
  });

  it('el primer paso a online (la pestaña abrió el socket tras pedir la lista) también refresca', async () => {
    const { store, realtime, list } = setup([note(1)]);
    store.start();
    await store.refetch();

    realtime.setStatus('online');
    await store.refetch();

    expect(list).toHaveBeenCalledTimes(2);
  });

  it('caer a offline no pide nada; y el estado "online" repetido tampoco', async () => {
    const { store, realtime, list } = setup([note(1)]);
    realtime.status = 'online';
    store.start();
    await store.refetch();

    realtime.setStatus('offline');
    realtime.setStatus('online');
    realtime.setStatus('online');
    await store.refetch();

    expect(list).toHaveBeenCalledTimes(2);
  });

  it('con una consulta en curso no lanza otra, salvo que se fuerce: entonces repite al terminar', async () => {
    const { store, list } = setup([note(1)]);
    let answer!: (value: ReturnType<typeof makeNotificationsResponse>) => void;
    list.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));

    const first = store.refetch();
    void store.refetch();
    expect(list).toHaveBeenCalledTimes(1);
    void store.refetch({ force: true });
    answer(makeNotificationsResponse([note(1)]));
    await first;

    expect(list).toHaveBeenCalledTimes(2);
  });

  it('si el refresco falla, conserva los avisos y marca "stale"', async () => {
    const { store, list } = setup([note(1)]);
    store.start();
    await store.refetch();

    list.mockRejectedValueOnce(new ApiError(0, null, { kind: 'timeout' }));
    await store.refetch();

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', stale: true });
    expect(ids(store)).toEqual([1]);

    await store.refetch();
    expect(store.getSnapshot().stale).toBe(false);
  });
});

describe('historial paginado', () => {
  it('"Cargar más" añade la página siguiente con su cursor y quita el cursor al llegar al final', async () => {
    const { store, list } = setup([note(5), note(4)]);
    list.mockResolvedValueOnce(makeNotificationsResponse([note(5), note(4)], { nextCursor: 'c1' }));
    store.start();
    await store.refetch();
    expect(store.getSnapshot().nextCursor).toBe('c1');

    list.mockResolvedValueOnce(
      makeNotificationsResponse([note(3), note(2)], { nextCursor: null, unreadCount: 4 }),
    );
    await store.loadMore();

    expect(list).toHaveBeenLastCalledWith({ cursor: 'c1', limit: 20 });
    expect(ids(store)).toEqual([5, 4, 3, 2]);
    expect(store.getSnapshot()).toMatchObject({ nextCursor: null, loadingMore: false });
  });

  it('no pide nada si no hay más páginas o ya hay una petición en curso', async () => {
    const { store, list } = setup([note(1)]);
    store.start();
    await store.refetch();

    await store.loadMore();

    expect(list).toHaveBeenCalledTimes(1);
  });

  it('un fallo al cargar más conserva lo que había y deja reintentar', async () => {
    const { store, list } = setup();
    list.mockResolvedValueOnce(makeNotificationsResponse([note(2)], { nextCursor: 'c1' }));
    store.start();
    await store.refetch();

    list.mockRejectedValueOnce(new ApiError(500, null));
    await store.loadMore();
    expect(store.getSnapshot()).toMatchObject({
      loadingMore: false,
      stale: true,
      nextCursor: 'c1',
    });

    list.mockResolvedValueOnce(makeNotificationsResponse([note(1)]));
    await store.loadMore();
    expect(ids(store)).toEqual([2, 1]);
  });

  it('refrescar la primera página no pierde las páginas ya cargadas ni su cursor', async () => {
    const { store, list } = setup();
    list.mockResolvedValueOnce(makeNotificationsResponse([note(4), note(3)], { nextCursor: 'c1' }));
    store.start();
    await store.refetch();
    list.mockResolvedValueOnce(makeNotificationsResponse([note(2), note(1)], { nextCursor: 'c2' }));
    await store.loadMore();

    list.mockResolvedValueOnce(
      makeNotificationsResponse([note(5), note(4), note(3)], { nextCursor: 'c1' }),
    );
    await store.refetch();

    expect(ids(store)).toEqual([5, 4, 3, 2, 1]);
    expect(store.getSnapshot().nextCursor).toBe('c2');
  });
});

describe('marcar como leído', () => {
  it('todo: cambia al instante y confirma con la API (el contador lo da el servidor)', async () => {
    const { store, markRead } = setup([note(2), note(1)]);
    store.start();
    await store.refetch();

    const done = store.markRead();
    expect(store.getSnapshot().unreadCount).toBe(0);
    expect(store.getSnapshot().items.every((item) => item.readAt !== null)).toBe(true);
    await done;

    expect(markRead).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('algunos: solo esos y resta del contador', async () => {
    const { store, markRead } = setup([note(3), note(2), note(1)]);
    markRead.mockResolvedValue({ unreadCount: 2 });
    store.start();
    await store.refetch();

    await store.markRead([2]);

    expect(markRead).toHaveBeenCalledWith([2]);
    expect(store.getSnapshot().unreadCount).toBe(2);
    expect(store.getSnapshot().items.find((item) => item.id === 2)?.readAt).not.toBeNull();
    expect(store.getSnapshot().items.find((item) => item.id === 3)?.readAt).toBeNull();
  });

  it('sin nada por marcar no llama a la API', async () => {
    const { store, markRead } = setup([note(1, { readAt: '2026-12-02T16:00:00Z' })]);
    store.start();
    await store.refetch();

    await store.markRead();
    await store.markRead([1]);

    expect(markRead).not.toHaveBeenCalled();
  });

  it('si la API falla, deshace el cambio y deja un mensaje de error', async () => {
    const { store, markRead } = setup([note(2), note(1)]);
    markRead.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));
    store.start();
    await store.refetch();

    await store.markRead();

    expect(store.getSnapshot().unreadCount).toBe(2);
    expect(store.getSnapshot().items.every((item) => item.readAt === null)).toBe(true);
    expect(store.getSnapshot().actionError?.message).toContain('No se pudo marcar como leído');

    store.dismissError();
    expect(store.getSnapshot().actionError).toBeNull();
  });

  it('un aviso que llega mientras se marca todo sigue contando como sin leer', async () => {
    const { store, realtime, markRead } = setup([note(1)]);
    store.start();
    await store.refetch();
    let answer!: (value: { unreadCount: number }) => void;
    markRead.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));

    const done = store.markRead();
    realtime.push(note(2));
    answer({ unreadCount: 0 });
    await done;

    expect(store.getSnapshot().unreadCount).toBe(1);
  });
});
