import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { closeRedis } from './redis.module';
import { createRedisClient } from './redis.factory';

describe('createRedisClient', () => {
  const clients: Array<{ disconnect: () => void }> = [];
  afterEach(() => {
    for (const client of clients.splice(0)) client.disconnect();
    vi.restoreAllMocks();
  });
  const create = (...args: Parameters<typeof createRedisClient>) => {
    const client = createRedisClient(...args);
    clients.push(client);
    return client;
  };

  it('lee el host, el puerto y el índice de base de datos de la URL', () => {
    const client = create('redis://localhost:6390/2', 'commands', { lazyConnect: true });

    expect(client.options).toMatchObject({ host: 'localhost', port: 6390, db: 2 });
  });

  it('la conexión de comandos falla pronto: reintenta una vez y vence a los 2 s', () => {
    const client = create('redis://localhost:6390/2', 'commands', { lazyConnect: true });

    expect(client.options).toMatchObject({
      connectionName: 'api-commands',
      maxRetriesPerRequest: 1,
      commandTimeout: 2000,
    });
  });

  it('la conexión de suscripción nunca se rinde (los comandos esperan a que Redis vuelva)', () => {
    const client = create('redis://localhost:6390/2', 'subscriber', { lazyConnect: true });

    expect(client.options).toMatchObject({
      connectionName: 'api-subscriber',
      maxRetriesPerRequest: null,
      autoResubscribe: true,
    });
  });

  it('las conexiones de comandos y de suscripción comparten el limitador: un solo aviso entre las dos', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const commands = create('redis://localhost:6391', 'commands', { lazyConnect: true });
    const subscriber = create('redis://localhost:6391', 'subscriber', { lazyConnect: true });

    commands.emit('error', new Error('ECONNREFUSED'));
    subscriber.emit('error', new Error('ECONNREFUSED'));

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('no se conecta hasta que haga falta con lazyConnect y no lanza si Redis no existe', async () => {
    const client = create('redis://localhost:1', 'commands', { lazyConnect: true });

    expect(client.status).toBe('wait');
  });

  it('un error de conexión no tumba el proceso: tiene un listener de error', () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const client = create('redis://localhost:6390', 'commands', { lazyConnect: true });

    expect(client.listenerCount('error')).toBeGreaterThan(0);
    expect(() => client.emit('error', new Error('ECONNREFUSED'))).not.toThrow();
  });

  it('con Redis caído escribe un solo aviso, sin credenciales, por muchos errores que haya', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const client = create('redis://usuario:secreto@localhost:6390/2', 'commands', {
      lazyConnect: true,
    });

    for (let i = 0; i < 500; i++) client.emit('error', new Error('ECONNREFUSED'));

    expect(warn).toHaveBeenCalledTimes(1);
    const [message] = warn.mock.calls[0] as [string];
    expect(message).toContain('redis://localhost:6390/2');
    expect(message).toContain('ECONNREFUSED');
    expect(message).not.toMatch(/secreto|usuario/);
  });
});

describe('closeRedis', () => {
  it('hace QUIT y luego corta si la conexión está lista', async () => {
    const client = { status: 'ready', quit: vi.fn().mockResolvedValue('OK'), disconnect: vi.fn() };

    await closeRedis(client);

    expect(client.quit).toHaveBeenCalledTimes(1);
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it('corta sin QUIT si la conexión no está lista (Redis caído): no se queda esperando', async () => {
    const client = { status: 'reconnecting', quit: vi.fn(), disconnect: vi.fn() };

    await closeRedis(client);

    expect(client.quit).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it('corta igualmente si QUIT falla', async () => {
    const client = {
      status: 'ready',
      quit: vi.fn().mockRejectedValue(new Error('cerrada')),
      disconnect: vi.fn(),
    };

    await expect(closeRedis(client)).resolves.toBeUndefined();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it('corta si QUIT no responde en 1 s', async () => {
    vi.useFakeTimers();
    const client = {
      status: 'ready',
      quit: vi.fn(() => new Promise(() => undefined)),
      disconnect: vi.fn(),
    };

    const closing = closeRedis(client);
    await vi.advanceTimersByTimeAsync(1000);
    await closing;
    vi.useRealTimers();

    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });
});
