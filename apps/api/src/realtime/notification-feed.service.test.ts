import { NOTIFICATIONS_CHANNEL, QUOTES_CHANNEL, type NotificationItem } from '@invertir/shared';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createChannelNamer } from '../redis/redis-channel';
import type { ChannelName, RedisSubscriber } from '../redis/redis.types';
import { NotificationFeedService } from './notification-feed.service';
import type { RealtimeGateway } from './realtime.gateway';

const NOTIFICATION: NotificationItem = {
  id: 9,
  alertId: null,
  data: {
    condition: { kind: 'rsi', direction: 'below', threshold: '30' },
    symbol: 'BTC/USD',
    name: 'Bitcoin / US Dollar',
    currency: 'USD',
    value: 28.4,
    reference: null,
    price: 90_000,
    quotedAt: '2026-12-01T15:00:00.000Z',
  },
  simulated: true,
  createdAt: '2026-12-01T15:00:01.000Z',
  readAt: null,
};

/** Nombre de canales en el índice 0 (el de desarrollo): los nombres de siempre. */
const DB_0 = createChannelNamer({});
/** Nombre de canales en el índice 2 (el de los tests de integración de la API). */
const DB_2 = createChannelNamer({ options: { db: 2 } });

function setup(
  subscribe: () => Promise<unknown> = () => Promise.resolve(1),
  channelName: ChannelName = DB_0,
) {
  const listeners: Array<(channel: string, message: string) => void> = [];
  const subscriber: RedisSubscriber = {
    subscribe: vi.fn(subscribe),
    on: vi.fn((_event, listener) => {
      listeners.push(listener);
    }),
  };
  const broadcastNotification = vi.fn();
  const service = new NotificationFeedService(
    subscriber,
    { broadcastNotification } as unknown as RealtimeGateway,
    channelName,
  );
  const emit = (channel: string, message: string) => {
    for (const listener of listeners) listener(channel, message);
  };
  return { service, subscriber, broadcastNotification, emit };
}

describe('NotificationFeedService', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('al arrancar se suscribe al canal notifications con la conexión dedicada', () => {
    const { service, subscriber } = setup();
    service.onApplicationBootstrap();
    expect(subscriber.subscribe).toHaveBeenCalledWith(NOTIFICATIONS_CHANNEL);
    expect(NOTIFICATIONS_CHANNEL).toBe('notifications');
    expect(subscriber.on).toHaveBeenCalledWith('message', expect.any(Function));
  });

  describe('en otro índice de base de datos (el 2, el de los tests de integración)', () => {
    it('se suscribe al canal con su sufijo y no al de siempre', () => {
      const { service, subscriber } = setup(undefined, DB_2);

      service.onApplicationBootstrap();

      expect(subscriber.subscribe).toHaveBeenCalledTimes(1);
      expect(subscriber.subscribe).toHaveBeenCalledWith('notifications:db2');
    });

    it('difunde lo del canal con sufijo e ignora el del canal sin sufijo (el de otra base de datos)', () => {
      const { service, broadcastNotification, emit } = setup(undefined, DB_2);
      service.onApplicationBootstrap();

      emit(NOTIFICATIONS_CHANNEL, JSON.stringify(NOTIFICATION));
      emit('notifications:db1', JSON.stringify(NOTIFICATION));
      expect(broadcastNotification).not.toHaveBeenCalled();

      emit('notifications:db2', JSON.stringify(NOTIFICATION));
      expect(broadcastNotification).toHaveBeenCalledTimes(1);
      expect(broadcastNotification).toHaveBeenCalledWith(NOTIFICATION);
    });

    it('los mensajes de log nombran el canal con sufijo', async () => {
      const { service, emit } = setup(() => Promise.reject(new Error('rechazado')), DB_2);
      service.onApplicationBootstrap();
      await vi.waitFor(() => expect(error).toHaveBeenCalled());
      expect(error).toHaveBeenCalledWith(expect.stringContaining('"notifications:db2"'));

      emit('notifications:db2', 'basura');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('"notifications:db2"'));
    });
  });

  it('no espera a Redis: arranca aunque el SUBSCRIBE no se complete', () => {
    const { service } = setup(() => new Promise(() => undefined));
    expect(() => service.onApplicationBootstrap()).not.toThrow();
  });

  it('un fallo del SUBSCRIBE se registra y no lanza; al apagar no se registra', async () => {
    const failing = setup(() => Promise.reject(new Error('rechazado')));
    failing.service.onApplicationBootstrap();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    expect(error).toHaveBeenCalledWith(expect.stringContaining('rechazado'));

    error.mockClear();
    let reject: (reason: Error) => void = () => undefined;
    const closing = setup(() => new Promise((_resolve, rej) => (reject = rej)));
    closing.service.onApplicationBootstrap();
    closing.service.beforeApplicationShutdown();
    reject(new Error('Connection is closed.'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(error).not.toHaveBeenCalled();
  });

  it('difunde cada aviso válido a todos los clientes', () => {
    const { service, broadcastNotification, emit } = setup();
    service.onApplicationBootstrap();
    emit(NOTIFICATIONS_CHANNEL, JSON.stringify(NOTIFICATION));
    expect(broadcastNotification).toHaveBeenCalledTimes(1);
    expect(broadcastNotification).toHaveBeenCalledWith(NOTIFICATION);
  });

  it('ignora los mensajes de otros canales (las cotizaciones, por ejemplo)', () => {
    const { service, broadcastNotification, emit } = setup();
    service.onApplicationBootstrap();
    emit(QUOTES_CHANNEL, JSON.stringify(NOTIFICATION));
    emit('otro', JSON.stringify(NOTIFICATION));
    expect(broadcastNotification).not.toHaveBeenCalled();
  });

  it.each([
    ['JSON inválido', '{no es json'],
    ['un texto', '"hola"'],
    ['un objeto sin la forma de un aviso', '{"id":1}'],
    ['un aviso sin data', JSON.stringify({ ...NOTIFICATION, data: null })],
    ['un id inválido', JSON.stringify({ ...NOTIFICATION, id: 0 })],
  ])('descarta con un aviso un mensaje con %s y no difunde nada', (_name, message) => {
    const { service, broadcastNotification, emit } = setup();
    service.onApplicationBootstrap();
    emit(NOTIFICATIONS_CHANNEL, message);
    expect(broadcastNotification).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no son un aviso válido'));
  });

  it('un mensaje inválido no impide difundir los siguientes', () => {
    const { service, broadcastNotification, emit } = setup();
    service.onApplicationBootstrap();
    emit(NOTIFICATIONS_CHANNEL, 'basura');
    emit(NOTIFICATIONS_CHANNEL, JSON.stringify(NOTIFICATION));
    expect(broadcastNotification).toHaveBeenCalledTimes(1);
  });

  it('limita los avisos: mil mensajes inválidos seguidos escriben uno solo', () => {
    const { service, emit } = setup();
    service.onApplicationBootstrap();
    for (let i = 0; i < 1000; i++) emit(NOTIFICATIONS_CHANNEL, 'basura');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('si difundir falla, lo registra con el id del aviso y no lanza', () => {
    const { service, broadcastNotification, emit } = setup();
    broadcastNotification.mockImplementation(() => {
      throw new Error('socket roto');
    });
    service.onApplicationBootstrap();
    expect(() => emit(NOTIFICATIONS_CHANNEL, JSON.stringify(NOTIFICATION))).not.toThrow();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('9'));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('socket roto'));
  });
});
