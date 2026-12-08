import {
  NOTIFICATIONS_CHANNEL,
  QUOTES_CHANNEL,
  TRACKING_CHANNEL,
  WS_EVENTS,
  WS_NAMESPACE,
  channelForDb,
  type NotificationItem,
  type Quote,
  type TrackingEvent,
} from '@invertir/shared';
import { Redis } from 'ioredis';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { NOW } from './seed';
import { sleep, startTestApi, testChannel, type TestApi } from './harness';
import { TEST_REDIS_DB, TEST_REDIS_URL } from './test-db';

/**
 * El pub/sub de Redis NO distingue índices de base de datos: sin el sufijo del índice, lo que
 * publica el worker (u otra API) en otro índice, o la app de desarrollo (índice 0), llegaría a los
 * clientes de esta API. Aquí la API de pruebas usa el índice 2: solo oye `quotes:db2` y
 * `notifications:db2`, y solo publica en `tracking:db2`.
 */

const quote = (price: number): Quote => ({
  symbol: 'AAPL',
  price,
  change: 1,
  changePercent: 0.5,
  volume: 1000,
  previousClose: price - 1,
  dayHigh: price + 1,
  dayLow: price - 2,
  updatedAt: '2026-04-01T15:00:00.000Z',
});

const notification = (id: number): NotificationItem => ({
  id,
  alertId: null,
  data: {
    condition: { kind: 'price', direction: 'above', threshold: '200' },
    symbol: 'AAPL',
    name: 'Apple Inc.',
    currency: 'USD',
    value: 201.5,
    reference: null,
    price: 201.5,
    quotedAt: '2026-04-01T15:00:00.000Z',
  },
  simulated: false,
  createdAt: '2026-04-01T15:00:01.000Z',
  readAt: null,
});

describe('Aislamiento de los canales de Redis por índice (integración: API real + Redis + Socket.IO)', () => {
  let api: TestApi;
  let socket: Socket;
  const quotes: Quote[] = [];
  const notifications: NotificationItem[] = [];

  async function waitUntil(condition: () => boolean, timeoutMs = 3000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('Tiempo de espera agotado');
      await sleep(10);
    }
  }

  beforeAll(async () => {
    api = await startTestApi();
    socket = io(`${api.baseUrl}${WS_NAMESPACE}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    socket.on(WS_EVENTS.quote, (received: Quote) => quotes.push(received));
    socket.on(WS_EVENTS.notification, (received: NotificationItem) => notifications.push(received));
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    await socket.emitWithAck(WS_EVENTS.subscribe, { symbols: ['AAPL'] });
  });

  afterAll(async () => {
    await api.prisma.alert.deleteMany();
    socket.disconnect();
    await api.stop();
  });

  it('el canal de pruebas lleva el sufijo del índice de su conexión', () => {
    expect(TEST_REDIS_DB).toBe(2);
    expect(testChannel(QUOTES_CHANNEL)).toBe('quotes:db2');
    expect(testChannel(QUOTES_CHANNEL)).toBe(channelForDb(QUOTES_CHANNEL, TEST_REDIS_DB));
    expect(testChannel(NOTIFICATIONS_CHANNEL)).toBe('notifications:db2');
  });

  it('un mensaje válido en los canales sin sufijo (o de otro índice) NO llega al cliente WebSocket; en los del índice 2, SÍ', async () => {
    // Primero lo que NO debe llegar (la app de desarrollo, índice 0; y el worker de los tests, 1)...
    await api.redis.publish(QUOTES_CHANNEL, JSON.stringify(quote(111)));
    await api.redis.publish(NOTIFICATIONS_CHANNEL, JSON.stringify(notification(1)));
    await api.redis.publish(channelForDb(QUOTES_CHANNEL, 1), JSON.stringify(quote(112)));
    await api.redis.publish(
      channelForDb(NOTIFICATIONS_CHANNEL, 1),
      JSON.stringify(notification(2)),
    );
    // ...y después lo que SÍ: Redis entrega en orden, así que si alguno de los anteriores hubiera
    // llegado, estaría ya en la lista cuando lleguen estos. No hay esperas fijas.
    await api.redis.publish(testChannel(QUOTES_CHANNEL), JSON.stringify(quote(222)));
    await api.redis.publish(testChannel(NOTIFICATIONS_CHANNEL), JSON.stringify(notification(3)));

    await waitUntil(() => quotes.length >= 1 && notifications.length >= 1);

    expect(quotes.map((received) => received.price)).toEqual([222]);
    expect(notifications.map((received) => received.id)).toEqual([3]);
  });

  it('lo que publica la API (el aviso de seguimiento) va solo al canal con sufijo', async () => {
    const watcher = new Redis(TEST_REDIS_URL);
    const plain: TrackingEvent[] = [];
    const suffixed: TrackingEvent[] = [];
    let sentinel = false;
    watcher.on('message', (channel, message) => {
      if (channel === 'tracking:sentinel') {
        sentinel = true;
        return;
      }
      const event = JSON.parse(message) as TrackingEvent;
      // Los avisos de esta API llevan la hora del reloj de los tests (NOW); los de la app de
      // desarrollo, que comparte el servidor Redis, la real.
      if (event.at !== NOW.toISOString()) return;
      if (channel === TRACKING_CHANNEL) plain.push(event);
      if (channel === testChannel(TRACKING_CHANNEL)) suffixed.push(event);
    });
    await watcher.subscribe(TRACKING_CHANNEL, testChannel(TRACKING_CHANNEL), 'tracking:sentinel');
    try {
      await request(api.baseUrl)
        .post('/api/v1/alerts')
        .send({
          symbol: 'AAPL',
          condition: { kind: 'price', direction: 'above', threshold: '200' },
        })
        .expect(201);
      // La API publica antes de responder: este mensaje llega después que el suyo, si lo hubo.
      await api.redis.publish('tracking:sentinel', 'fin');
      await waitUntil(() => sentinel);

      expect(suffixed).toEqual([{ reason: 'alerts', at: NOW.toISOString() }]);
      expect(plain).toEqual([]);
    } finally {
      watcher.disconnect();
    }
  });
});
