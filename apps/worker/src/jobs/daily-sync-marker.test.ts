import { describe, expect, it } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import {
  DAILY_SYNC_MARKER_PREFIX,
  RedisDailySyncMarker,
  type MarkerRedis,
} from './daily-sync-marker';

/** Redis mínimo: solo valores en texto. Guarda también la forma de llamar a `set`. */
class MemoryRedis implements MarkerRedis {
  readonly values = new Map<string, string>();
  readonly setCalls: unknown[][] = [];
  failWith: Error | undefined;

  async get(key: string): Promise<string | null> {
    if (this.failWith) throw this.failWith;
    return this.values.get(key) ?? null;
  }

  async set(key: string, value: string, ...rest: unknown[]): Promise<unknown> {
    if (this.failWith) throw this.failWith;
    this.setCalls.push([key, value, ...rest]);
    this.values.set(key, value);
    return 'OK';
  }
}

function setup() {
  const redis = new MemoryRedis();
  const logger = recordingLogger();
  return { redis, logger, marker: new RedisDailySyncMarker(redis, logger) };
}

const AT = new Date('2026-12-07T22:15:07.000Z');

describe('RedisDailySyncMarker', () => {
  it('sin marca no hay fecha', async () => {
    const { marker } = setup();

    expect(await marker.lastDone('markets', 'mock')).toBeUndefined();
  });

  it('devuelve lo que se anotó, por ámbito', async () => {
    const { marker } = setup();

    await marker.record('markets', 'mock', AT);

    expect(await marker.lastDone('markets', 'mock')).toEqual(AT);
    expect(await marker.lastDone('irish', 'mock')).toBeUndefined();
  });

  it('guarda una clave por ámbito y SIN caducidad (sobrevive a los reinicios)', async () => {
    const { redis, marker } = setup();

    await marker.record('markets', 'real', AT);
    await marker.record('irish', 'real', AT);

    expect([...redis.values.keys()].sort()).toEqual([
      `${DAILY_SYNC_MARKER_PREFIX}irish`,
      `${DAILY_SYNC_MARKER_PREFIX}markets`,
    ]);
    // Solo clave y valor: ni EX, ni PX, ni EXAT.
    expect(redis.setCalls.every((call) => call.length === 2)).toBe(true);
  });

  it('anotar otra vez sustituye la anterior', async () => {
    const { marker } = setup();
    const later = new Date(AT.getTime() + 86_400_000);

    await marker.record('markets', 'mock', AT);
    await marker.record('markets', 'mock', later);

    expect(await marker.lastDone('markets', 'mock')).toEqual(later);
  });

  it('una marca de otro tipo de datos cuenta como si no hubiera ninguna (mock a real y al revés)', async () => {
    const { marker } = setup();

    await marker.record('markets', 'mock', AT);

    expect(await marker.lastDone('markets', 'real')).toBeUndefined();
    expect(await marker.lastDone('markets', 'mock')).toEqual(AT);

    await marker.record('markets', 'real', AT);

    expect(await marker.lastDone('markets', 'mock')).toBeUndefined();
  });

  it.each([
    ['texto que no es JSON', 'no es json'],
    ['JSON que no es un objeto', '42'],
    ['null', 'null'],
    ['sin fecha', JSON.stringify({ kind: 'mock' })],
    ['fecha que no es texto', JSON.stringify({ kind: 'mock', at: 1_765_000_000_000 })],
    ['fecha inválida', JSON.stringify({ kind: 'mock', at: 'ayer por la tarde' })],
    ['tipo desconocido', JSON.stringify({ kind: 'otro', at: AT.toISOString() })],
  ])('un valor corrupto (%s) se trata como «sin marca» y no lanza', async (_name, value) => {
    const { redis, marker } = setup();
    redis.values.set(`${DAILY_SYNC_MARKER_PREFIX}markets`, value);

    expect(await marker.lastDone('markets', 'mock')).toBeUndefined();
  });

  it('si Redis falla al leer, actúa como si no hubiera marca y avisa', async () => {
    const { redis, logger, marker } = setup();
    redis.failWith = new Error('Connection is closed.');

    expect(await marker.lastDone('markets', 'mock')).toBeUndefined();
    expect(logger.text('warn')).toContain('no se pudo leer');
    expect(logger.text('warn')).toContain('Connection is closed.');
  });

  it('si Redis falla al anotar, no lanza (el job ya terminó bien) y avisa', async () => {
    const { redis, logger, marker } = setup();
    redis.failWith = new Error('Connection is closed.');

    await expect(marker.record('markets', 'mock', AT)).resolves.toBeUndefined();
    expect(logger.text('warn')).toContain('no se pudo anotar');
  });
});
