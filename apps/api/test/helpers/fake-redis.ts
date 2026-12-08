import type { TestingModuleBuilder } from '@nestjs/testing';
import { vi } from 'vitest';

import { REDIS_COMMANDS, REDIS_SUBSCRIBER } from '../../src/redis/redis.constants';

/**
 * Redis simulado: los tests unitarios y HTTP no necesitan (ni deben tocar) un Redis real.
 *
 * @param db Índice de base de datos que dice tener la conexión de comandos (`options.db` de ioredis);
 *   de ahí sale el sufijo de los canales pub/sub.
 */
export function createFakeRedis(db = 0) {
  const listeners: Array<(channel: string, message: string) => void> = [];
  const commands = {
    status: 'ready',
    options: { db },
    ping: vi.fn().mockResolvedValue('PONG'),
    mget: vi.fn().mockResolvedValue([]),
    get: vi.fn().mockResolvedValue(null),
    publish: vi.fn().mockResolvedValue(1),
    quit: vi.fn().mockResolvedValue('OK'),
    disconnect: vi.fn(),
  };
  const subscriber = {
    status: 'ready',
    subscribe: vi.fn().mockResolvedValue(1),
    on: vi.fn((_event: 'message', listener: (channel: string, message: string) => void) => {
      listeners.push(listener);
    }),
    quit: vi.fn().mockResolvedValue('OK'),
    disconnect: vi.fn(),
  };
  return {
    commands,
    subscriber,
    /** Simula un mensaje publicado en un canal. */
    publish: (channel: string, message: string) => {
      for (const listener of listeners) listener(channel, message);
    },
  };
}

/** Sustituye las dos conexiones de Redis de `AppModule` por las simuladas. */
export function withFakeRedis(
  builder: TestingModuleBuilder,
  fake: ReturnType<typeof createFakeRedis> = createFakeRedis(),
): TestingModuleBuilder {
  return builder
    .overrideProvider(REDIS_COMMANDS)
    .useValue(fake.commands)
    .overrideProvider(REDIS_SUBSCRIBER)
    .useValue(fake.subscriber);
}
