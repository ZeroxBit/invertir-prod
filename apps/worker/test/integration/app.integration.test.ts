import 'reflect-metadata';

import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../src/app.module';
import {
  EARNINGS_CALENDAR_QUEUE,
  JOB_QUEUE_PORT,
  NEWS_QUEUE,
  QUEUE_NAME,
  REDIS_CHANNELS,
  REDIS_CLIENT,
} from '../../src/constants';
import { MSG_NO_KEY as MSG_CALENDAR_NO_KEY } from '../../src/earnings-calendar/messages';
import { JobsStartup } from '../../src/jobs/jobs.startup';
import type { JobQueuePort } from '../../src/jobs/queue-port';
import { MSG_NO_KEY } from '../../src/news/messages';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { TrackingService } from '../../src/tracking/tracking.service';
import { TEST_CHANNELS } from './constants';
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

  it('escucha los canales con el índice de su conexión: lo publicado SIN sufijo (desarrollo) no le llega', async () => {
    expect(app.get(REDIS_CHANNELS, { strict: false })).toEqual(TEST_CHANNELS);
    // Las cuatro suscripciones del worker (favoritos, seguimiento, fundamentales y noticias) usan el
    // nombre con sufijo.
    const channels = (await redis.pubsub('CHANNELS', '*:db1')) as string[];
    expect(channels).toEqual(
      expect.arrayContaining([
        TEST_CHANNELS.favorites,
        TEST_CHANNELS.tracking,
        TEST_CHANNELS.fundamentalsRequest,
        TEST_CHANNELS.newsRequest,
      ]),
    );
    expect(TEST_CHANNELS.newsRequest).toBe('news-request:db1');

    const tracking = app.get(TrackingService, { strict: false });
    const recalculate = vi.spyOn(tracking, 'recalculate');
    const event = JSON.stringify({ reason: 'portfolio', at: new Date().toISOString() });
    try {
      await redis.publish('tracking', event);
      await new Promise((resolve) => setTimeout(resolve, 3000)); // más que la ventana de 2 s
      expect(recalculate).not.toHaveBeenCalled();

      await redis.publish(TEST_CHANNELS.tracking, event);
      await waitFor('recálculo por el aviso del índice 1', async () =>
        recalculate.mock.calls.length > 0 ? true : undefined,
      );
    } finally {
      recalculate.mockRestore();
    }
  });

  it('sin marca previa recupera el daily-sync de mercados y de irlandeses al arrancar, y anota que terminaron (sin caducidad)', async () => {
    for (const scope of ['markets', 'irish']) {
      const key = `daily-sync:last-ok:${scope}`;
      const raw = await waitFor(key, async () => (await redis.get(key)) ?? undefined);
      const mark = JSON.parse(raw) as { kind: string; at: string };

      expect(mark.kind).toBe('mock');
      expect(new Date(mark.at).getTime()).toBeGreaterThan(Date.now() - 5 * 60_000);
      expect(await redis.ttl(key)).toBe(-1); // sin caducidad: sobrevive a los reinicios
    }
  });

  it('un reinicio con la marca al día no vuelve a encolar el daily-sync de mercados; con una marca de datos reales, sí', async () => {
    const startup = app.get(JobsStartup, { strict: false });
    const queue = app.get<JobQueuePort>(JOB_QUEUE_PORT, { strict: false });
    const add = vi.spyOn(queue, 'add');
    const marketsJobs = () =>
      add.mock.calls.filter(
        ([name, data]) =>
          name === 'daily-sync' && (data as { scope?: string } | undefined)?.scope === 'markets',
      );
    try {
      await startup.run();
      expect(marketsJobs()).toHaveLength(0);
      expect(add.mock.calls.map(([name]) => name)).toContain('backfill');

      // Una marca de otro tipo de datos (p. ej. de antes de cambiar a datos reales) no cuenta.
      await redis.set(
        'daily-sync:last-ok:markets',
        JSON.stringify({ kind: 'real', at: new Date().toISOString() }),
      );
      add.mockClear();
      await startup.run();
      expect(marketsJobs()).toHaveLength(1);
    } finally {
      add.mockRestore();
    }
  });

  it('anota en app_settings con qué datos se sincronizó el catálogo: mismo tipo no lo repite; otro tipo, sí', async () => {
    const setting = async () =>
      (await prisma.appSetting.findUnique({ where: { key: 'catalog_data_kind' } }))?.value;
    expect(await waitFor('catalog_data_kind', async () => (await setting()) ?? undefined)).toBe(
      'mock',
    );
    const startup = app.get(JobsStartup, { strict: false });
    const queue = app.get<JobQueuePort>(JOB_QUEUE_PORT, { strict: false });
    const add = vi.spyOn(queue, 'add');
    const catalogJobs = () => add.mock.calls.filter(([name]) => name === 'catalog-sync');
    try {
      await startup.run();
      expect(catalogJobs()).toHaveLength(0); // catálogo reciente y del mismo tipo

      // Un catálogo de datos reales con el worker en modo mock (o a la inversa) se da por caducado.
      await prisma.appSetting.update({
        where: { key: 'catalog_data_kind' },
        data: { value: 'real' },
      });
      await startup.run();
      expect(catalogJobs()).toHaveLength(1);
      // El job encolado lo ejecuta el worker y deja el registro en el tipo actual.
      expect(
        await waitFor('catalog_data_kind', async () => {
          const value = await setting();
          return value === 'mock' ? value : undefined;
        }),
      ).toBe('mock');

      // Sin registro (instalación anterior): se sincroniza una vez.
      add.mockClear();
      await prisma.appSetting.delete({ where: { key: 'catalog_data_kind' } });
      await startup.run();
      expect(catalogJobs()).toHaveLength(1);
      await waitFor('catalog_data_kind', async () => (await setting()) ?? undefined);
      add.mockClear();
      await startup.run();
      expect(catalogJobs()).toHaveLength(0);
    } finally {
      add.mockRestore();
    }
  });

  it('sin FINNHUB_API_KEY las noticias no salen a la red: las cuatro categorías quedan unavailable con el mensaje de la clave', async () => {
    const feeds = await waitFor('categorías de noticias', async () => {
      const rows = await prisma.$queryRawUnsafe<
        Array<{ category: string; status: string; message: string | null }>
      >(`SELECT category::text, status::text, message FROM news_feeds ORDER BY category::text`);
      return rows.length === 4 ? rows : undefined;
    });

    expect(feeds.map((feed) => feed.category)).toEqual(['crypto', 'forex', 'general', 'merger']);
    for (const feed of feeds) {
      expect(feed).toMatchObject({ status: 'unavailable', message: MSG_NO_KEY });
    }
    expect(await count('SELECT count(*)::int AS n FROM news_articles')).toBe(0);
    // Sin clave no se registra el job periódico ni se encola nada en la cola de noticias.
    const news = app.get<Queue>(getQueueToken(NEWS_QUEUE), { strict: false });
    expect(await news.getJobSchedulers()).toEqual([]);
    expect(await news.getWaitingCount()).toBe(0);
  });

  it('sin FINNHUB_API_KEY el calendario de resultados no sale a la red: queda unavailable con el mensaje de la clave', async () => {
    const sync = await waitFor('estado del calendario', async () => {
      const rows = await prisma.$queryRawUnsafe<Array<{ status: string; message: string | null }>>(
        `SELECT status::text, message FROM earnings_calendar_sync WHERE id = 1`,
      );
      return rows[0];
    });

    expect(sync).toEqual({ status: 'unavailable', message: MSG_CALENDAR_NO_KEY });
    expect(await count('SELECT count(*)::int AS n FROM earnings_calendar')).toBe(0);
    // Sin clave no se registra el job periódico ni se encola nada en la cola del calendario.
    const calendar = app.get<Queue>(getQueueToken(EARNINGS_CALENDAR_QUEUE), { strict: false });
    expect(await calendar.getJobSchedulers()).toEqual([]);
    expect(await calendar.getWaitingCount()).toBe(0);
  });

  it('se apaga limpiamente: cierra Redis y no deja el job en curso a medias', async () => {
    const client = app.get<Redis>(REDIS_CLIENT, { strict: false });
    expect(client.status).toBe('ready');

    const started = Date.now();
    await app.close();

    expect(Date.now() - started).toBeLessThan(20_000);
    expect(client.status).toBe('end');
    // El latido se borra al apagar (si no, `market-data:reset` creería que el worker sigue en marcha) y
    // nada lo vuelve a escribir.
    expect(await redis.exists('worker:heartbeat', 'worker:quote-interval-seconds')).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await redis.exists('worker:heartbeat', 'worker:quote-interval-seconds')).toBe(0);
    const active = await count(`SELECT count(*)::int AS n FROM instruments`);
    expect(active).toBeGreaterThan(0);
  });
});
