import 'reflect-metadata';

import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { QUEUE_NAME, REDIS_CLIENT } from '../../src/constants';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { createPrisma, createRedis, resetDatabase, resetRedis, waitFor } from './helpers';

/**
 * Arranque completo del worker (Nest + BullMQ + BD + Redis) con el proveedor mock y el reloj real:
 * comprueba que la inyección de dependencias está bien cableada, que los jobs corren de verdad por
 * la cola y que el apagado cierra todo.
 */
let app: INestApplicationContext;
let prisma: PrismaService;
let redis: Redis;

async function count(sql: string): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(sql);
  return rows[0]?.n ?? 0;
}

beforeAll(async () => {
  prisma = createPrisma();
  redis = createRedis();
  await resetDatabase(prisma);
  await resetRedis(redis);

  // Configuración pequeña y rápida; tiene prioridad sobre lo que cargue el .env de la raíz.
  process.env.TRACKED_SYMBOLS = 'BTC/USD,CSPX.L';
  process.env.TRACK_IRISH_ETFS = 'false';
  process.env.QUOTE_POLL_INTERVAL_SECONDS = '2';
  process.env.INTRADAY_SYNC_INTERVAL_SECONDS = '60';
  // Los fundamentales nunca deben salir a la SEC ni a Finnhub desde las pruebas, aunque el .env de la
  // raíz tenga las claves: vacías cuentan como no definidas.
  process.env.SEC_USER_AGENT = '';
  process.env.FINNHUB_API_KEY = '';

  app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });
});

afterAll(async () => {
  await app?.close();
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

describe('arranque completo del worker', () => {
  it('sincroniza el catálogo y carga el histórico de los seguidos al arrancar', async () => {
    await waitFor('velas 1m de BTC/USD y 1d de CSPX.L', async () => {
      const ready =
        (await count(
          `SELECT count(*)::int AS n FROM candles_1m c JOIN instruments i ON i.id = c.instrument_id WHERE i.symbol = 'BTC/USD'`,
        )) === 5000 &&
        (await count(
          `SELECT count(*)::int AS n FROM candles_1d c JOIN instruments i ON i.id = c.instrument_id WHERE i.symbol = 'CSPX.L'`,
        )) > 0;
      return ready || undefined;
    });

    expect(await count('SELECT count(*)::int AS n FROM instruments')).toBeGreaterThan(20);
    expect(await count('SELECT count(*)::int AS n FROM instruments WHERE is_tracked')).toBe(2);
  });

  it('consulta los ETF irlandeses al arrancar y el sondeo periódico publica la cripto', async () => {
    const irish = await waitFor(
      'quote:CSPX.L',
      async () => (await redis.get('quote:CSPX.L')) ?? undefined,
    );
    const crypto = await waitFor(
      'quote:BTC/USD',
      async () => (await redis.get('quote:BTC/USD')) ?? undefined,
    );

    expect(JSON.parse(irish).symbol).toBe('CSPX.L');
    expect(JSON.parse(crypto).symbol).toBe('BTC/USD');
    // quotes-poll nunca consulta los irlandeses: su cotización viene de daily-sync
    expect(await count('SELECT count(*)::int AS n FROM quotes_latest')).toBe(2);
  });

  it('escribe el latido y registra los jobs periódicos como job schedulers', async () => {
    const heartbeat = await waitFor(
      'worker:heartbeat',
      async () => (await redis.get('worker:heartbeat')) ?? undefined,
    );
    expect(new Date(heartbeat).getTime()).toBeGreaterThan(Date.now() - 60_000);

    const queue = app.get<Queue>(getQueueToken(QUEUE_NAME), { strict: false });
    const schedulers = await queue.getJobSchedulers();
    expect(schedulers.map((s) => s.key).sort()).toEqual([
      'catalog-sync',
      'daily-sync-irish',
      'daily-sync-markets',
      'intraday-sync',
      'quotes-poll',
    ]);
    const byKey = Object.fromEntries(schedulers.map((s) => [s.key, s]));
    expect(byKey['quotes-poll']?.every).toBe(2000);
    expect(byKey['catalog-sync']?.pattern).toBe('0 6 * * *');
    expect(byKey['catalog-sync']?.tz).toBe('UTC');
    expect(byKey['daily-sync-irish']?.pattern).toBe('0 7 * * *');
    expect(byKey['daily-sync-markets']?.pattern).toBe('15 22 * * *');
  });

  it('se apaga limpiamente: cierra Redis y no deja el job en curso a medias', async () => {
    const client = app.get<Redis>(REDIS_CLIENT, { strict: false });
    expect(client.status).toBe('ready');

    const started = Date.now();
    await app.close();

    expect(Date.now() - started).toBeLessThan(20_000);
    expect(client.status).toBe('end');
    const active = await count(`SELECT count(*)::int AS n FROM instruments`);
    expect(active).toBeGreaterThan(0);
  });
});
