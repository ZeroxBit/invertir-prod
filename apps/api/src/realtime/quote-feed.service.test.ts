import { QUOTES_CHANNEL, type Quote } from '@invertir/shared';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createChannelNamer } from '../redis/redis-channel';
import type { ChannelName, RedisSubscriber } from '../redis/redis.types';
import { QuoteFeedService } from './quote-feed.service';
import type { RealtimeGateway } from './realtime.gateway';

const QUOTE: Quote = {
  symbol: 'BTC/USD',
  price: 91_000.5,
  change: 100,
  changePercent: 0.11,
  volume: 0,
  previousClose: 90_900.5,
  dayHigh: 91_500,
  dayLow: 90_000,
  updatedAt: '2026-12-01T15:00:00.000Z',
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
  const broadcastQuote = vi.fn();
  const service = new QuoteFeedService(
    subscriber,
    { broadcastQuote } as unknown as RealtimeGateway,
    channelName,
  );
  const emit = (channel: string, message: string) => {
    for (const listener of listeners) listener(channel, message);
  };
  return { service, subscriber, broadcastQuote, emit };
}

describe('QuoteFeedService', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('al arrancar se suscribe al canal quotes con la conexión dedicada', () => {
    const { service, subscriber } = setup();

    service.onApplicationBootstrap();

    expect(subscriber.subscribe).toHaveBeenCalledWith(QUOTES_CHANNEL);
    expect(QUOTES_CHANNEL).toBe('quotes');
    expect(subscriber.on).toHaveBeenCalledWith('message', expect.any(Function));
  });

  describe('en otro índice de base de datos (el 2, el de los tests de integración)', () => {
    it('se suscribe al canal con su sufijo y no al de siempre', () => {
      const { service, subscriber } = setup(undefined, DB_2);

      service.onApplicationBootstrap();

      expect(subscriber.subscribe).toHaveBeenCalledTimes(1);
      expect(subscriber.subscribe).toHaveBeenCalledWith('quotes:db2');
    });

    it('difunde lo del canal con sufijo e ignora el del canal sin sufijo (el de otra base de datos)', () => {
      const { service, broadcastQuote, emit } = setup(undefined, DB_2);
      service.onApplicationBootstrap();

      emit(QUOTES_CHANNEL, JSON.stringify(QUOTE));
      expect(broadcastQuote).not.toHaveBeenCalled();
      emit('quotes:db1', JSON.stringify(QUOTE));
      expect(broadcastQuote).not.toHaveBeenCalled();

      emit('quotes:db2', JSON.stringify(QUOTE));
      expect(broadcastQuote).toHaveBeenCalledTimes(1);
      expect(broadcastQuote).toHaveBeenCalledWith(QUOTE);
    });

    it('los mensajes de log nombran el canal con sufijo', async () => {
      const { service, emit } = setup(() => Promise.reject(new Error('rechazado')), DB_2);
      service.onApplicationBootstrap();
      await vi.waitFor(() => expect(error).toHaveBeenCalled());
      expect(error).toHaveBeenCalledWith(expect.stringContaining('"quotes:db2"'));

      emit('quotes:db2', 'basura');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('"quotes:db2"'));
    });
  });

  it('no espera a Redis: arranca aunque el SUBSCRIBE no se complete (Redis caído)', () => {
    const { service } = setup(() => new Promise(() => undefined));

    expect(() => service.onApplicationBootstrap()).not.toThrow();
  });

  it('un fallo del SUBSCRIBE se registra y no lanza', async () => {
    const { service } = setup(() => Promise.reject(new Error('rechazado')));

    service.onApplicationBootstrap();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());

    expect(error).toHaveBeenCalledWith(expect.stringContaining('rechazado'));
  });

  it('al apagar no registra como error que se rechace el SUBSCRIBE pendiente', async () => {
    let rejectSubscribe: (error: Error) => void = () => undefined;
    const { service } = setup(() => new Promise((_resolve, reject) => (rejectSubscribe = reject)));
    service.onApplicationBootstrap();

    service.beforeApplicationShutdown();
    rejectSubscribe(new Error('Connection is closed.'));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(error).not.toHaveBeenCalled();
  });

  it('difunde cada cotización válida a la sala de su símbolo', () => {
    const { service, broadcastQuote, emit } = setup();
    service.onApplicationBootstrap();

    emit(QUOTES_CHANNEL, JSON.stringify(QUOTE));

    expect(broadcastQuote).toHaveBeenCalledTimes(1);
    expect(broadcastQuote).toHaveBeenCalledWith(QUOTE);
  });

  it('ignora los mensajes de otros canales', () => {
    const { service, broadcastQuote, emit } = setup();
    service.onApplicationBootstrap();

    emit('otro-canal', JSON.stringify(QUOTE));

    expect(broadcastQuote).not.toHaveBeenCalled();
  });

  it.each([
    ['JSON inválido', '{no es json'],
    ['un texto', '"hola"'],
    ['un objeto sin la forma de Quote', '{"symbol":"AAPL","price":"mucho"}'],
    ['un símbolo inválido', JSON.stringify({ ...QUOTE, symbol: 'no válido' })],
    ['un precio no numérico', JSON.stringify({ ...QUOTE, price: null })],
  ])('descarta con un aviso un mensaje con %s y no difunde nada', (_name, message) => {
    const { service, broadcastQuote, emit } = setup();
    service.onApplicationBootstrap();

    emit(QUOTES_CHANNEL, message);

    expect(broadcastQuote).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no son una cotización válida'));
  });

  it('un mensaje inválido no impide difundir los siguientes', () => {
    const { service, broadcastQuote, emit } = setup();
    service.onApplicationBootstrap();

    emit(QUOTES_CHANNEL, 'basura');
    emit(QUOTES_CHANNEL, JSON.stringify(QUOTE));

    expect(broadcastQuote).toHaveBeenCalledTimes(1);
  });

  it('limita los avisos: mil mensajes inválidos seguidos escriben uno solo', () => {
    const { service, emit } = setup();
    service.onApplicationBootstrap();

    for (let i = 0; i < 1000; i++) emit(QUOTES_CHANNEL, 'basura');

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('si difundir falla, lo registra y no lanza (no debe romper la suscripción)', () => {
    const { service, broadcastQuote, emit } = setup();
    broadcastQuote.mockImplementation(() => {
      throw new Error('socket roto');
    });
    service.onApplicationBootstrap();

    expect(() => emit(QUOTES_CHANNEL, JSON.stringify(QUOTE))).not.toThrow();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('BTC/USD'));
  });
});
