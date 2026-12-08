import {
  NOTIFICATIONS_CHANNEL,
  NOTIFICATIONS_DEFAULT_LIMIT,
  NOTIFICATIONS_MAX_LIMIT,
  WS_EVENTS,
  WS_NAMESPACE,
  type AlertNotificationData,
  type NotificationItem,
  type NotificationsResponse,
} from '@invertir/shared';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { sleep, startTestApi, testChannel, type TestApi } from './harness';

/** Instantánea de un disparo (`AlertNotificationData`). */
const data = (price: number): AlertNotificationData => ({
  condition: { kind: 'price', direction: 'above', threshold: '200' },
  symbol: 'AAPL',
  name: 'Apple Inc.',
  currency: 'USD',
  value: price,
  reference: null,
  price,
  quotedAt: '2026-04-01T15:00:00.000Z',
});

/** La instantánea como la guarda Prisma (JSON). */
const asJson = (value: AlertNotificationData): Prisma.InputJsonValue =>
  value as unknown as Prisma.InputJsonValue;

/** Un aviso como lo publica el worker en Redis. */
const published = (id: number, overrides: Record<string, unknown> = {}): NotificationItem => ({
  id,
  alertId: null,
  data: data(200 + id),
  simulated: false,
  createdAt: '2026-04-01T15:00:00.000Z',
  readAt: null,
  ...(overrides as Partial<NotificationItem>),
});

/** Tiempo que se espera para dar por sentado que un evento NO va a llegar. */
const QUIET_MS = 400;

describe('Avisos (integración: API real + PostgreSQL + Redis + Socket.IO)', () => {
  let api: TestApi;
  let aaplId: number;
  const sockets: Socket[] = [];

  const http = (method: 'get' | 'post', path = '') =>
    request(api.baseUrl)[method](`/api/v1/notifications${path}`);
  const list = async (query = ''): Promise<NotificationsResponse> =>
    (await http('get', query).expect(200)).body as NotificationsResponse;
  const markRead = (body?: object) => http('post', '/read').send(body);

  /** Inserta `count` avisos (del más antiguo al más reciente) y devuelve sus ids en ese orden. */
  async function insert(count: number, readAt: Date | null = null): Promise<number[]> {
    const ids: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const row = await api.prisma.notification.create({
        data: {
          instrumentId: aaplId,
          data: asJson(data(200 + i)),
          createdAt: new Date(Date.UTC(2026, 2, 20, 12, 0, i)),
          readAt,
        },
      });
      ids.push(row.id);
    }
    return ids;
  }

  async function connect(): Promise<{ socket: Socket; received: NotificationItem[] }> {
    const socket = io(`${api.baseUrl}${WS_NAMESPACE}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    const received: NotificationItem[] = [];
    socket.on(WS_EVENTS.notification, (item: NotificationItem) => received.push(item));
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    return { socket, received };
  }

  async function waitFor(condition: () => boolean, timeoutMs = 3000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('Tiempo de espera agotado');
      await sleep(10);
    }
  }

  beforeAll(async () => {
    api = await startTestApi();
    aaplId = (await api.prisma.instrument.findUniqueOrThrow({ where: { symbol: 'AAPL' } })).id;
  });

  afterAll(async () => {
    await api.prisma.notification.deleteMany();
    await api.stop();
  });

  beforeEach(async () => {
    await api.prisma.notification.deleteMany();
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.disconnect();
  });

  describe('GET /notifications', () => {
    it('vacío: sin avisos, contador a cero y sin cursor', async () => {
      const response = await http('get').expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({ items: [], unreadCount: 0, nextCursor: null });
    });

    it('del más reciente al más antiguo, con la forma del contrato', async () => {
      const [first, second] = await insert(2);
      const body = await list();
      expect(body.items.map((item) => item.id)).toEqual([second, first]);
      expect(body.items[0]).toEqual({
        id: second,
        alertId: null,
        data: data(201),
        simulated: false,
        createdAt: '2026-03-20T12:00:01.000Z',
        readAt: null,
      });
      expect(body.unreadCount).toBe(2);
      expect(body.nextCursor).toBeNull();
    });

    it(`${NOTIFICATIONS_DEFAULT_LIMIT} por página por defecto; el cursor sigue sin repetir ni saltarse ninguno`, async () => {
      const ids = await insert(45);
      const seen: number[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page: NotificationsResponse = await list(
          cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`,
        );
        // El contador es el de todos los avisos (también los que llegan entre página y página).
        expect(page.unreadCount).toBe(pages === 0 ? 45 : 48);
        expect(page.items.length).toBeLessThanOrEqual(NOTIFICATIONS_DEFAULT_LIMIT);
        seen.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
        pages += 1;
        // Llegan avisos nuevos mientras se pagina: no desplazan las páginas siguientes.
        if (pages === 1) await insert(3);
      } while (cursor !== null);

      expect(pages).toBe(3);
      expect(seen).toEqual([...ids].reverse());
    });

    it('limit: acota la página, y el límite exacto no deja un cursor de más', async () => {
      await insert(5);
      const page = await list('?limit=2');
      expect(page.items).toHaveLength(2);
      expect(page.nextCursor).not.toBeNull();
      expect((await list('?limit=5')).nextCursor).toBeNull();
      expect((await list('?limit=5')).items).toHaveLength(5);
    });

    it('unread: solo los no leídos, y el contador es el de todos', async () => {
      const [read, unread] = [await insert(2, new Date('2026-03-21T00:00:00Z')), await insert(3)];
      const body = await list('?unread=true');
      expect(body.items.map((item) => item.id)).toEqual([...unread].reverse());
      expect(body.unreadCount).toBe(3);
      expect((await list('?unread=false')).items).toHaveLength(read.length + unread.length);
      const readItem = (await list()).items.find((item) => item.id === read[0]);
      expect(readItem?.readAt).toBe('2026-03-21T00:00:00.000Z');
    });

    it('un aviso conserva su alerta; si la alerta se borra, alertId es null', async () => {
      const alert = await api.prisma.alert.create({
        data: { instrumentId: aaplId, kind: 'price', direction: 'above', threshold: 200 },
      });
      const row = await api.prisma.notification.create({
        data: { alertId: alert.id, instrumentId: aaplId, data: asJson(data(210)) },
      });
      expect((await list()).items[0]?.alertId).toBe(alert.id);
      await api.prisma.alert.delete({ where: { id: alert.id } });
      const item = (await list()).items.find((candidate) => candidate.id === row.id);
      expect(item?.alertId).toBeNull();
    });

    it('rechaza parámetros inválidos: 400', async () => {
      await http('get', '?limit=0').expect(400);
      await http('get', `?limit=${NOTIFICATIONS_MAX_LIMIT + 1}`).expect(400);
      await http('get', '?limit=1.5').expect(400);
      await http('get', '?unread=1').expect(400);
      const bad = await http('get', '?cursor=no-es-un-cursor').expect(400);
      expect(JSON.stringify(bad.body)).toContain('cursor no es válido');
      // Un cursor bien formado pero de otra cosa.
      const foreign = Buffer.from(JSON.stringify({ d: '2026-01-01', i: 5 })).toString('base64url');
      await http('get', `?cursor=${foreign}`).expect(200);
      const evil = Buffer.from(JSON.stringify({ i: 'x' })).toString('base64url');
      await http('get', `?cursor=${evil}`).expect(400);
    });
  });

  describe('POST /notifications/read', () => {
    it('sin ids marca todos y devuelve el contador a cero', async () => {
      await insert(4);
      const response = await markRead({}).expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({ unreadCount: 0 });
      const body = await list();
      expect(body.items.every((item) => item.readAt !== null)).toBe(true);
    });

    it('sin cuerpo también marca todos', async () => {
      await insert(2);
      expect((await markRead().expect(200)).body).toEqual({ unreadCount: 0 });
    });

    it('con ids marca solo esos, sin tocar la fecha de los que ya estaban leídos', async () => {
      const [a, b, c] = await insert(3);
      const alreadyRead = await api.prisma.notification.update({
        where: { id: a },
        data: { readAt: new Date('2026-03-21T00:00:00Z') },
      });
      const response = await markRead({ ids: [a, b] }).expect(200);
      expect(response.body).toEqual({ unreadCount: 1 });
      const stored = await api.prisma.notification.findMany({ orderBy: { id: 'asc' } });
      expect(stored[0]?.readAt?.toISOString()).toBe(alreadyRead.readAt?.toISOString());
      expect(stored[1]?.readAt).not.toBeNull();
      expect(stored[2]?.id).toBe(c);
      expect(stored[2]?.readAt).toBeNull();
    });

    it('con la hora del reloj de la API, y ids que no existen se ignoran', async () => {
      const [a] = await insert(1);
      expect((await markRead({ ids: [a, 999_999] }).expect(200)).body).toEqual({ unreadCount: 0 });
      const stored = await api.prisma.notification.findUniqueOrThrow({ where: { id: a ?? 0 } });
      expect(stored.readAt?.toISOString()).toBe('2026-04-01T12:00:00.000Z');
    });

    it('ids vacío no marca ninguno', async () => {
      await insert(2);
      expect((await markRead({ ids: [] }).expect(200)).body).toEqual({ unreadCount: 2 });
    });

    it('rechaza ids inválidos, repetidos o de más, y campos desconocidos', async () => {
      await markRead({ ids: [0] }).expect(400);
      await markRead({ ids: [-1] }).expect(400);
      await markRead({ ids: [1.5] }).expect(400);
      await markRead({ ids: ['1'] }).expect(400);
      await markRead({ ids: [1, 1] }).expect(400);
      await markRead({ ids: 'todos' }).expect(400);
      await markRead({ ids: Array.from({ length: 501 }, (_unused, i) => i + 1) }).expect(400);
      await markRead({ todos: true }).expect(400);
    });
  });

  describe('evento WebSocket "notification"', () => {
    const publish = (message: string) =>
      api.redis.publish(testChannel(NOTIFICATIONS_CHANNEL), message);

    it('un aviso del canal llega a TODOS los clientes conectados, sin suscribirse a nada', async () => {
      const [a, b] = [await connect(), await connect()];
      const item = published(77, { alertId: 5 });
      await publish(JSON.stringify(item));

      await waitFor(() => a.received.length === 1 && b.received.length === 1);
      expect(a.received[0]).toEqual(item);
      expect(b.received[0]).toEqual(item);
    });

    it('valida antes de reenviar: lo que no es un aviso se descarta y los siguientes siguen llegando', async () => {
      const client = await connect();
      await publish('no es json');
      await publish(JSON.stringify({ id: 'x' }));
      await publish(JSON.stringify({ ...published(1), data: { symbol: 'AAPL' } }));
      await publish(JSON.stringify({ ...published(2), simulated: 'no' }));
      await publish(JSON.stringify([published(3)]));
      await sleep(QUIET_MS);
      expect(client.received).toEqual([]);

      await publish(JSON.stringify(published(4)));
      await waitFor(() => client.received.length === 1);
      expect(client.received[0]?.id).toBe(4);
    });

    it('reenvía una copia limpia: sin los campos de más', async () => {
      const client = await connect();
      await publish(
        JSON.stringify({ ...published(9), secreto: 'x', data: { ...data(1), extra: 1 } }),
      );
      await waitFor(() => client.received.length === 1);
      expect(client.received[0]).toEqual(published(9, { data: data(1) }));
    });

    it('un cliente que se conecta después no recibe los avisos anteriores', async () => {
      await publish(JSON.stringify(published(5)));
      await sleep(QUIET_MS);
      const late = await connect();
      await sleep(QUIET_MS);
      expect(late.received).toEqual([]);
    });
  });
});
