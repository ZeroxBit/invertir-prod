import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { WorkerRequestPublisher, type WorkerRequestRedis } from './worker-request-publisher';

const redis = (overrides: Partial<WorkerRequestRedis> = {}): WorkerRequestRedis => ({
  status: 'ready',
  publish: vi.fn().mockResolvedValue(1),
  ...overrides,
});

function setup(client: WorkerRequestRedis) {
  const logger = new Logger('Prueba');
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  return { warn, publisher: new WorkerRequestPublisher(client, 'canal:db2', logger, 'No se pudo') };
}

describe('WorkerRequestPublisher', () => {
  it('publica el objeto en JSON en el canal indicado', async () => {
    const client = redis();
    const { publisher, warn } = setup(client);

    await expect(publisher.publish({ symbol: 'KO' })).resolves.toBe(true);

    expect(client.publish).toHaveBeenCalledWith('canal:db2', '{"symbol":"KO"}');
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['connecting', 'reconnecting', 'end', 'wait'])(
    'con la conexión en %s no lo intenta, devuelve false y avisa',
    async (status) => {
      const client = redis({ status });
      const { publisher, warn } = setup(client);

      await expect(publisher.publish({})).resolves.toBe(false);

      expect(client.publish).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('No se pudo: '));
    },
  );

  it('si publicar falla no lanza, devuelve false y el aviso lleva el motivo', async () => {
    const { publisher, warn } = setup(
      redis({ publish: vi.fn().mockRejectedValue(new Error('Command timed out')) }),
    );

    await expect(publisher.publish({})).resolves.toBe(false);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Command timed out'));
  });

  it('limita los avisos del log', async () => {
    const { publisher, warn } = setup(redis({ status: 'end' }));
    for (let i = 0; i < 100; i++) await publisher.publish({});
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
