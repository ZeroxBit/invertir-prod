import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  NOTIFICATIONS_CHANNEL,
  type ApiErrorBody,
  type NotificationItem,
  type NotificationsResponse,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import {
  INVALID_CURSOR_ERROR,
  NotificationsService,
} from '../src/notifications/notifications.service';
import { RealtimeGateway } from '../src/realtime/realtime.gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { createFakeRedis, withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP de los avisos con el servicio y Redis simulados (sin BD ni Redis reales). */

const item: NotificationItem = {
  id: 4,
  alertId: 3,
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
};

describe('Avisos (HTTP, servicio y Redis simulados)', () => {
  let app: INestApplication;
  let subscribedAtStartup: unknown[][] = [];
  const redis = createFakeRedis();
  const notifications = {
    list: vi.fn<NotificationsService['list']>(),
    markRead: vi.fn<NotificationsService['markRead']>(),
  };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(NotificationsService)
        .useValue(notifications),
      redis,
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
    subscribedAtStartup = [...redis.subscriber.subscribe.mock.calls];
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    notifications.list
      .mockReset()
      .mockResolvedValue({ items: [item], unreadCount: 1, nextCursor: 'abc' });
    notifications.markRead.mockReset().mockResolvedValue({ unreadCount: 0 });
  });

  describe('GET /api/v1/notifications', () => {
    it('200 con la página, el contador y el cursor, con no-store', async () => {
      const response = await http().get('/api/v1/notifications').expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body as NotificationsResponse).toEqual({
        items: [item],
        unreadCount: 1,
        nextCursor: 'abc',
      });
    });

    it('unread, cursor y limit llegan al servicio ya convertidos', async () => {
      await http().get('/api/v1/notifications?unread=true&cursor=abc&limit=5').expect(200);
      expect(notifications.list).toHaveBeenCalledWith(
        expect.objectContaining({ unread: true, cursor: 'abc', limit: 5 }),
      );
    });

    it.each(['unread=1', 'limit=0', 'limit=101', 'limit=x', 'cursor=' + 'x'.repeat(201), 'x=1'])(
      '400 con %s',
      async (query) => {
        await http().get(`/api/v1/notifications?${query}`).expect(400);
        expect(notifications.list).not.toHaveBeenCalled();
      },
    );

    it('un cursor que el servicio rechaza es un 400 con su mensaje', async () => {
      const { BadRequestException } = await import('@nestjs/common');
      notifications.list.mockRejectedValue(new BadRequestException(INVALID_CURSOR_ERROR));
      const response = await http().get('/api/v1/notifications?cursor=zzz').expect(400);
      expect((response.body as ApiErrorBody).message).toBe(INVALID_CURSOR_ERROR);
    });
  });

  describe('POST /api/v1/notifications/read', () => {
    it('200 (no 201) con el contador; sin cuerpo marca todos', async () => {
      const response = await http().post('/api/v1/notifications/read').expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({ unreadCount: 0 });
      expect(notifications.markRead).toHaveBeenCalledWith(undefined);
    });

    it('con ids marca solo esos', async () => {
      await http()
        .post('/api/v1/notifications/read')
        .send({ ids: [1, 2] })
        .expect(200);
      expect(notifications.markRead).toHaveBeenCalledWith([1, 2]);
    });

    it('ids vacío: no se confunde con "todos"', async () => {
      await http().post('/api/v1/notifications/read').send({ ids: [] }).expect(200);
      expect(notifications.markRead).toHaveBeenCalledWith([]);
    });

    it.each([
      ['ids con ceros', { ids: [0] }],
      ['ids con texto', { ids: ['1'] }],
      ['ids repetidos', { ids: [1, 1] }],
      ['ids que no es una lista', { ids: 5 }],
      ['campos desconocidos', { todos: true }],
    ])('400 con %s', async (_name, body) => {
      await http().post('/api/v1/notifications/read').send(body).expect(400);
      expect(notifications.markRead).not.toHaveBeenCalled();
    });
  });

  describe('avisos por tiempo real', () => {
    it('lo que llega por el canal notifications se reenvía a los clientes, validado', () => {
      const gateway = app.get(RealtimeGateway);
      const broadcast = vi
        .spyOn(gateway, 'broadcastNotification')
        .mockImplementation(() => undefined);

      redis.publish(NOTIFICATIONS_CHANNEL, JSON.stringify(item));
      redis.publish(NOTIFICATIONS_CHANNEL, JSON.stringify({ ...item, id: 'x' }));
      redis.publish(NOTIFICATIONS_CHANNEL, 'basura');

      expect(broadcast).toHaveBeenCalledTimes(1);
      expect(broadcast).toHaveBeenCalledWith(item);
      // Se suscribió al canal al arrancar (los contadores de las simulaciones se limpian entre tests).
      expect(subscribedAtStartup).toContainEqual([NOTIFICATIONS_CHANNEL]);
    });
  });
});
