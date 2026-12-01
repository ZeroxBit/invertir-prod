import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { connectForReset } from '../../src/cli/connections';
import { runMarketDataReset, type CliIo } from '../../src/cli/reset-cli';
import { parseWorkerConfig } from '../../src/config/env.schema';
import { PrismaMarketDataAdmin } from '../../src/db/market-data-admin.store';
import { PrismaSettingsStore } from '../../src/db/settings.store';
import {
  DataKindMismatchError,
  ensureDataKind,
  type SettingsStore,
} from '../../src/data-kind/data-kind';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { recordingLogger } from '../helpers/fakes';
import { TEST_DATABASE_URL, TEST_REDIS_URL } from './constants';
import { createPrisma, createRedis, resetDatabase, resetRedis } from './helpers';

let prisma: PrismaService;
let redis: Redis;
let settings: SettingsStore;
let admin: PrismaMarketDataAdmin;

beforeAll(() => {
  prisma = createPrisma();
  redis = createRedis();
  settings = new PrismaSettingsStore(prisma);
  admin = new PrismaMarketDataAdmin(prisma);
});

afterAll(async () => {
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await resetRedis(redis);
});

/** Un instrumento con una vela diaria, una de 1 minuto y una cotización. */
async function seedMarketData(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    INSERT INTO instruments (symbol, name, exchange, type, currency, is_tracked)
    VALUES ('AAPL', 'Apple Inc.', 'NASDAQ', 'stock', 'USD', true), ('MSFT', 'Microsoft', 'NASDAQ', 'stock', 'USD', false)`);
  await prisma.$executeRawUnsafe(`
    INSERT INTO candles_1d (instrument_id, time, open, high, low, close, volume)
    SELECT id, '2026-11-30T00:00:00Z', 1, 2, 0.5, 1.5, 10 FROM instruments`);
  await prisma.$executeRawUnsafe(`
    INSERT INTO candles_1m (instrument_id, time, open, high, low, close, volume)
    SELECT id, '2026-11-30T15:00:00Z', 1, 2, 0.5, 1.5, 10 FROM instruments`);
  await prisma.$executeRawUnsafe(`
    INSERT INTO quotes_latest (instrument_id, price, change, change_percent, volume, previous_close, day_high, day_low, quoted_at)
    SELECT id, 1, 0, 0, 0, 1, 1, 1, now() FROM instruments`);
}

async function count(table: string): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT count(*)::int AS n FROM ${table}`,
  );
  return rows[0]?.n ?? 0;
}

describe('ensureDataKind (BD real)', () => {
  it('BD nueva: registra el tipo actual en app_settings', async () => {
    const logger = recordingLogger();

    await ensureDataKind({ settings, admin, provider: 'mock', logger });

    expect(await settings.get('market_data_kind')).toBe('mock');
    const [row] = await prisma.$queryRaw<Array<{ value: string; recent: boolean }>>`
      SELECT value, updated_at > now() - interval '1 minute' AS recent FROM app_settings`;
    expect(row).toEqual({ value: 'mock', recent: true });
  });

  it('BD con velas y sin valor: asume mock; con proveedor real NO arranca', async () => {
    await seedMarketData();
    const logger = recordingLogger();

    await expect(
      ensureDataKind({ settings, admin, provider: 'twelvedata', logger }),
    ).rejects.toBeInstanceOf(DataKindMismatchError);

    expect(await settings.get('market_data_kind')).toBe('mock');
    expect(await count('candles_1d')).toBe(2); // no se borra nada
    expect(logger.text('warn')).toContain('se asumen datos simulados (mock)');
  });

  it('con el mismo tipo sigue normal, también con live o twelvedata si el tipo es real', async () => {
    const logger = recordingLogger();
    await ensureDataKind({ settings, admin, provider: 'live', logger });

    await expect(ensureDataKind({ settings, admin, provider: 'twelvedata', logger })).resolves.toBe(
      'real',
    );
    await expect(ensureDataKind({ settings, admin, provider: 'mock', logger })).rejects.toThrow(
      /datos de mercado REALES/,
    );
  });

  it('hasCandles distingue una BD vacía de una con velas', async () => {
    expect(await admin.hasCandles()).toBe(false);
    await seedMarketData();
    expect(await admin.hasCandles()).toBe(true);
  });
});

describe('market-data:reset (BD y Redis de prueba)', () => {
  const env = {
    DATABASE_URL: TEST_DATABASE_URL,
    REDIS_URL: TEST_REDIS_URL,
    MARKET_DATA_PROVIDER: 'twelvedata',
  };

  function runReset(argv: string[], answers: string[] = []) {
    const out: string[] = [];
    const err: string[] = [];
    const io: CliIo = {
      print: (text) => out.push(text),
      printError: (text) => err.push(text),
      ask: async () => answers.shift() ?? '',
    };
    return runMarketDataReset({ argv, env, io, connect: connectForReset }).then((code) => ({
      code,
      out: out.join('\n'),
      err: err.join('\n'),
    }));
  }

  it('vacía velas y cotizaciones, conserva los instrumentos, borra quote:* y registra el tipo', async () => {
    await seedMarketData();
    await settings.set('market_data_kind', 'mock');
    await redis.set('quote:AAPL', '{}');
    await redis.set('quote:BTC/USD', '{}');
    await redis.set('worker:other', 'no se toca');
    await redis.set('bull:market-data:id', '1');

    const { code, out } = await runReset(['--yes']);

    expect(code).toBe(0);
    expect(out).toContain('candles_1m: 2 filas');
    expect(out).toContain('2 claves quote:*');
    expect(await count('candles_1m')).toBe(0);
    expect(await count('candles_1d')).toBe(0);
    expect(await count('quotes_latest')).toBe(0);
    expect(await count('instruments')).toBe(2);
    expect(await settings.get('market_data_kind')).toBe('real');
    expect(await redis.keys('quote:*')).toEqual([]);
    expect(await redis.get('worker:other')).toBe('no se toca');
    expect(await redis.get('bull:market-data:id')).toBe('1');
  });

  it('tras limpiar, arrancar con el nuevo proveedor ya no da el error de mezcla', async () => {
    await seedMarketData();
    await settings.set('market_data_kind', 'mock');
    const logger = recordingLogger();
    await expect(ensureDataKind({ settings, admin, provider: 'live', logger })).rejects.toThrow(
      DataKindMismatchError,
    );

    await runReset(['--yes']);

    await expect(ensureDataKind({ settings, admin, provider: 'live', logger })).resolves.toBe(
      'real',
    );
  });

  it('sin --yes pide confirmación: con «no» no borra nada', async () => {
    await seedMarketData();
    await redis.set('quote:AAPL', '{}');

    const { code, out } = await runReset([], ['no']);

    expect(code).toBe(0);
    expect(out).toContain('Cancelado');
    expect(await count('candles_1d')).toBe(2);
    expect(await redis.exists('quote:AAPL')).toBe(1);
  });

  it('sin --yes y con «si» borra', async () => {
    await seedMarketData();

    const { code } = await runReset([], ['si']);

    expect(code).toBe(0);
    expect(await count('candles_1d')).toBe(0);
  });

  it('se niega si la BD no es local, sin tocar nada', async () => {
    await seedMarketData();
    const out: string[] = [];
    const err: string[] = [];
    const code = await runMarketDataReset({
      argv: ['--yes'],
      env: { ...env, DATABASE_URL: 'postgresql://invertir:x@db.example.com:5432/invertir' },
      io: { print: (t) => out.push(t), printError: (t) => err.push(t), ask: async () => 'si' },
      connect: connectForReset,
    });

    expect(code).toBe(1);
    expect(err.join('\n')).toContain('locales');
    expect(await count('candles_1d')).toBe(2);
  });

  it('el entorno de prueba usa el índice 1 de Redis y la BD invertir_test_worker', () => {
    const config = parseWorkerConfig(env);

    expect(config.redisUrl).toBe('redis://localhost:6390/1');
    expect(config.databaseUrl).toContain('/invertir_test_worker?');
  });
});
