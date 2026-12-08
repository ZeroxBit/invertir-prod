import {
  MAX_SYMBOLS_PER_REQUEST,
  MAX_WS_SUBSCRIPTIONS,
  type NotificationItem,
  type Quote,
} from '@invertir/shared';
import { Logger } from '@nestjs/common';
import type { Socket } from 'socket.io';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RedisCommands } from '../redis/redis.types';
import { RealtimeGateway } from './realtime.gateway';

const quote = (symbol: string, price = 100): Quote => ({
  symbol,
  price,
  change: 1,
  changePercent: 1,
  volume: 10,
  previousClose: 99,
  dayHigh: 101,
  dayLow: 98,
  updatedAt: '2026-12-01T15:00:00.000Z',
});

/** Socket simulado con salas reales (el comportamiento de `join` y `leave` de Socket.IO). */
function createSocket() {
  const rooms = new Set<string>(['id-del-socket']);
  const emit = vi.fn();
  const socket = {
    id: 'id-del-socket',
    rooms,
    join: vi.fn((room: string) => {
      rooms.add(room);
    }),
    leave: vi.fn((room: string) => {
      rooms.delete(room);
    }),
    emit,
  };
  return {
    socket: socket as unknown as Socket,
    rooms,
    emit,
    join: socket.join,
    leave: socket.leave,
  };
}

function createGateway(overrides: Partial<RedisCommands> = {}) {
  const redis: RedisCommands = {
    status: 'ready',
    ping: vi.fn(),
    mget: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
  const gateway = new RealtimeGateway(redis);
  const toEmit = vi.fn();
  const to = vi.fn(() => ({ emit: toEmit }));
  gateway.server = { to } as never;
  return { gateway, redis, to, toEmit };
}

describe('RealtimeGateway.subscribe', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('une al cliente a la sala de cada símbolo', async () => {
    const { gateway } = createGateway();
    const { socket, rooms } = createSocket();

    await gateway.subscribe(socket, { symbols: ['AAPL', 'EUR/USD'] });

    expect(rooms).toEqual(new Set(['id-del-socket', 'quote:AAPL', 'quote:EUR/USD']));
  });

  it('normaliza los símbolos antes de unirse a las salas y los devuelve en el acuse', async () => {
    const { gateway } = createGateway();
    const { socket, rooms } = createSocket();

    const ack = await gateway.subscribe(socket, { symbols: [' aapl ', 'eur/usd', 'AAPL'] });

    expect(rooms.has('quote:AAPL')).toBe(true);
    expect(rooms.has('quote:EUR/USD')).toBe(true);
    expect(ack).toEqual({ symbols: ['AAPL', 'EUR/USD'] });
  });

  it('envía al instante al propio cliente la última cotización de Redis de cada símbolo', async () => {
    const mget = vi
      .fn()
      .mockResolvedValue([
        JSON.stringify(quote('AAPL', 190)),
        JSON.stringify(quote('EUR/USD', 1.08)),
      ]);
    const { gateway, to } = createGateway({ mget });
    const { socket, emit } = createSocket();

    await gateway.subscribe(socket, { symbols: ['AAPL', 'EUR/USD'] });

    expect(mget).toHaveBeenCalledWith('quote:AAPL', 'quote:EUR/USD');
    expect(emit.mock.calls).toEqual([
      ['quote', quote('AAPL', 190)],
      ['quote', quote('EUR/USD', 1.08)],
    ]);
    // Es un envío directo a ese cliente, no a la sala: nadie más recibe el estado inicial.
    expect(to).not.toHaveBeenCalled();
  });

  it('solo envía los símbolos que tienen cotización en Redis', async () => {
    const mget = vi.fn().mockResolvedValue([null, JSON.stringify(quote('MSFT', 400))]);
    const { gateway } = createGateway({ mget });
    const { socket, emit } = createSocket();

    await gateway.subscribe(socket, { symbols: ['AAPL', 'MSFT'] });

    expect(emit.mock.calls).toEqual([['quote', quote('MSFT', 400)]]);
  });

  it('ignora, con un aviso, una cotización inválida guardada en Redis y sigue con las demás', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const mget = vi.fn().mockResolvedValue(['{"symbol":"AAPL"}', JSON.stringify(quote('MSFT'))]);
    const { gateway } = createGateway({ mget });
    const { socket, emit } = createSocket();

    await gateway.subscribe(socket, { symbols: ['AAPL', 'MSFT'] });

    expect(emit.mock.calls).toEqual([['quote', quote('MSFT')]]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('AAPL'));
  });

  it('con Redis caído se suscribe igual (recibirá las nuevas) y no espera ni lanza', async () => {
    const mget = vi.fn();
    const { gateway } = createGateway({ status: 'reconnecting', mget });
    const { socket, rooms, emit } = createSocket();

    const ack = await gateway.subscribe(socket, { symbols: ['AAPL'] });

    expect(ack).toEqual({ symbols: ['AAPL'] });
    expect(rooms.has('quote:AAPL')).toBe(true);
    expect(mget).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('si Redis falla al leer, se suscribe igual y no lanza', async () => {
    const mget = vi.fn().mockRejectedValue(new Error('Command timed out'));
    const { gateway } = createGateway({ mget });
    const { socket, rooms, emit } = createSocket();

    await expect(gateway.subscribe(socket, { symbols: ['AAPL'] })).resolves.toEqual({
      symbols: ['AAPL'],
    });
    expect(rooms.has('quote:AAPL')).toBe(true);
    expect(emit).not.toHaveBeenCalled();
  });

  it('con una lista vacía no hace nada y no consulta Redis', async () => {
    const { gateway, redis } = createGateway();
    const { socket, join, emit } = createSocket();

    await expect(gateway.subscribe(socket, { symbols: [] })).resolves.toEqual({ symbols: [] });
    expect(join).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
    expect(redis.mget).not.toHaveBeenCalled();
  });

  it('suscribirse otra vez a un símbolo es idempotente y reenvía su estado actual', async () => {
    const mget = vi.fn().mockResolvedValue([JSON.stringify(quote('AAPL'))]);
    const { gateway } = createGateway({ mget });
    const { socket, rooms, join, emit } = createSocket();

    await gateway.subscribe(socket, { symbols: ['AAPL'] });
    await gateway.subscribe(socket, { symbols: ['AAPL'] });

    expect(join).toHaveBeenCalledTimes(1);
    expect([...rooms].filter((room) => room.startsWith('quote:'))).toEqual(['quote:AAPL']);
    expect(emit).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['sin cuerpo', undefined],
    ['un texto', 'AAPL'],
    ['sin symbols', {}],
    ['symbols que no es una lista', { symbols: 'AAPL' }],
    ['un símbolo inválido', { symbols: ['AAPL', 'AA$PL'] }],
    ['un símbolo que no es un texto', { symbols: [5] }],
    [
      `más de ${MAX_SYMBOLS_PER_REQUEST} símbolos`,
      { symbols: Array.from({ length: MAX_SYMBOLS_PER_REQUEST + 1 }, (_u, i) => `S${i}`) },
    ],
  ])(
    'con %s emite error en español, responde con el mismo error y no se suscribe a nada',
    async (_name, body) => {
      const { gateway, redis } = createGateway();
      const { socket, rooms, emit } = createSocket();

      const ack = await gateway.subscribe(socket, body);

      expect(ack).toEqual({ message: expect.any(String) });
      expect(emit).toHaveBeenCalledTimes(1);
      expect(emit).toHaveBeenCalledWith('error', ack);
      expect([...rooms]).toEqual(['id-del-socket']);
      expect(redis.mget).not.toHaveBeenCalled();
    },
  );

  it('un símbolo inválido no suscribe ni siquiera a los válidos de la misma petición', async () => {
    const { gateway } = createGateway();
    const { socket, rooms } = createSocket();

    await gateway.subscribe(socket, { symbols: ['AAPL', 'MSFT', 'AA$PL'] });

    expect(rooms.has('quote:AAPL')).toBe(false);
    expect(rooms.has('quote:MSFT')).toBe(false);
  });

  describe(`límite de ${MAX_WS_SUBSCRIPTIONS} suscripciones por conexión`, () => {
    const symbols = (from: number, count: number) =>
      Array.from({ length: count }, (_unused, i) => `S${from + i}`);

    it('permite llegar exactamente al máximo', async () => {
      const { gateway } = createGateway();
      const { socket, rooms } = createSocket();

      await gateway.subscribe(socket, { symbols: symbols(0, 30) });
      const ack = await gateway.subscribe(socket, { symbols: symbols(30, 20) });

      expect(ack).toEqual({ symbols: symbols(30, 20) });
      expect([...rooms].filter((room) => room.startsWith('quote:'))).toHaveLength(
        MAX_WS_SUBSCRIPTIONS,
      );
    });

    it('rechaza, sin suscribir nada de esa petición, la que supera el máximo', async () => {
      const { gateway } = createGateway();
      const { socket, rooms, emit } = createSocket();
      await gateway.subscribe(socket, { symbols: symbols(0, 30) });

      const ack = await gateway.subscribe(socket, { symbols: symbols(30, 21) });

      expect(ack).toEqual({
        message: `Una conexión puede estar suscrita como máximo a ${MAX_WS_SUBSCRIPTIONS} símbolos`,
      });
      expect(emit).toHaveBeenCalledWith('error', ack);
      expect([...rooms].filter((room) => room.startsWith('quote:'))).toHaveLength(30);
    });

    it('no cuenta dos veces los símbolos a los que ya está suscrito', async () => {
      const { gateway } = createGateway();
      const { socket } = createSocket();
      await gateway.subscribe(socket, { symbols: symbols(0, 50) });

      const ack = await gateway.subscribe(socket, { symbols: symbols(10, 20) });

      expect(ack).toEqual({ symbols: symbols(10, 20) });
    });

    it('al desuscribirse libera sitio para nuevas suscripciones', async () => {
      const { gateway } = createGateway();
      const { socket } = createSocket();
      await gateway.subscribe(socket, { symbols: symbols(0, 50) });
      await gateway.unsubscribe(socket, { symbols: symbols(0, 5) });

      const ack = await gateway.subscribe(socket, { symbols: ['NUEVO1', 'NUEVO2'] });

      expect(ack).toEqual({ symbols: ['NUEVO1', 'NUEVO2'] });
    });

    it('la sala propia del socket no cuenta como suscripción', async () => {
      const { gateway } = createGateway();
      const { socket } = createSocket();

      const ack = await gateway.subscribe(socket, { symbols: symbols(0, 50) });

      expect(ack).toEqual({ symbols: symbols(0, 50) });
    });
  });
});

describe('RealtimeGateway.unsubscribe', () => {
  it('saca al cliente de las salas de esos símbolos y conserva las demás', async () => {
    const { gateway } = createGateway();
    const { socket, rooms } = createSocket();
    await gateway.subscribe(socket, { symbols: ['AAPL', 'MSFT', 'EUR/USD'] });

    const ack = await gateway.unsubscribe(socket, { symbols: ['aapl', 'eur/usd'] });

    expect(ack).toEqual({ symbols: ['AAPL', 'EUR/USD'] });
    expect(rooms).toEqual(new Set(['id-del-socket', 'quote:MSFT']));
  });

  it('desuscribirse de lo que no se está suscrito no es un error', async () => {
    const { gateway } = createGateway();
    const { socket, emit } = createSocket();

    await expect(gateway.unsubscribe(socket, { symbols: ['AAPL'] })).resolves.toEqual({
      symbols: ['AAPL'],
    });
    expect(emit).not.toHaveBeenCalled();
  });

  it('con una carga inválida emite error en español y no toca las salas', async () => {
    const { gateway } = createGateway();
    const { socket, rooms, emit } = createSocket();
    await gateway.subscribe(socket, { symbols: ['AAPL'] });

    const ack = await gateway.unsubscribe(socket, { symbols: 'AAPL' });

    expect(ack).toEqual({ message: expect.stringContaining('lista de símbolos') });
    expect(emit).toHaveBeenCalledWith('error', ack);
    expect(rooms.has('quote:AAPL')).toBe(true);
  });
});

describe('RealtimeGateway.broadcastQuote', () => {
  it('emite la cotización solo a la sala de su símbolo', () => {
    const { gateway, to, toEmit } = createGateway();

    gateway.broadcastQuote(quote('EUR/USD', 1.09));

    expect(to).toHaveBeenCalledWith('quote:EUR/USD');
    expect(toEmit).toHaveBeenCalledWith('quote', quote('EUR/USD', 1.09));
  });

  it('no falla si el servidor de Socket.IO todavía no está listo', () => {
    const gateway = new RealtimeGateway({ status: 'ready' } as RedisCommands);

    expect(() => gateway.broadcastQuote(quote('AAPL'))).not.toThrow();
  });
});

describe('RealtimeGateway.broadcastNotification', () => {
  const notification: NotificationItem = {
    id: 5,
    alertId: 2,
    data: {
      condition: { kind: 'price', direction: 'above', threshold: '200' },
      symbol: 'AAPL',
      name: 'Apple Inc.',
      currency: 'USD',
      value: 201.5,
      reference: null,
      price: 201.5,
      quotedAt: '2026-12-01T15:00:00.000Z',
    },
    simulated: false,
    createdAt: '2026-12-01T15:00:01.000Z',
    readAt: null,
  };

  it('emite el aviso a TODOS los clientes conectados, no a una sala', () => {
    const { gateway, to } = createGateway();
    const emit = vi.fn();
    gateway.server = { emit, to } as never;

    gateway.broadcastNotification(notification);

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('notification', notification);
    expect(to).not.toHaveBeenCalled();
  });

  it('no falla si el servidor de Socket.IO todavía no está listo', () => {
    const gateway = new RealtimeGateway({ status: 'ready' } as RedisCommands);

    expect(() => gateway.broadcastNotification(notification)).not.toThrow();
  });
});
