import 'reflect-metadata';

import { NEWS_FEED_CATEGORIES } from '@invertir/shared';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Module, type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ClockModule } from '../../src/common/clock.module';
import { AppConfigModule } from '../../src/config/config.module';
import type { WorkerConfig } from '../../src/config/env.schema';
import {
  EARNINGS_CALENDAR_QUEUE,
  EARNINGS_CALENDAR_SOURCE,
  FINNHUB_SOURCE,
  NEWS_QUEUE,
  NEWS_SOURCE,
  REDIS_CHANNELS,
  REDIS_CLIENT,
  WORKER_CONFIG,
} from '../../src/constants';
import { EarningsCalendarModule } from '../../src/earnings-calendar/earnings-calendar.module';
import { EARNINGS_CALENDAR_EVERY_MS } from '../../src/earnings-calendar/queue-port';
import { FundamentalsModule } from '../../src/fundamentals/fundamentals.module';
import { NewsModule } from '../../src/news/news.module';
import { NEWS_FEEDS_EVERY_MS } from '../../src/news/queue-port';
import { PrismaModule } from '../../src/prisma/prisma.module';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { parseRedisUrl } from '../../src/redis/redis-options';
import { RedisModule } from '../../src/redis/redis.module';
import { TEST_CHANNELS } from './constants';
import { createPrisma, createRedis, resetDatabase, resetRedis, waitFor } from './helpers';

/**
 * Cableado de las noticias en el contenedor de Nest con una clave de Finnhub (falsa): UN solo cliente
 * de Finnhub para todo el proceso (fundamentales y noticias), el job periódico, el canal con sufijo y el
 * apagado. El cliente es el real, pero con su `fetch` sustituido: ninguna petición sale a la red.
 */
const probe = vi.hoisted(() => ({
  instances: [] as unknown[],
  requests: [] as string[],
  tokens: new Set<string>(),
}));

vi.mock('@invertir/fundamentals', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@invertir/fundamentals')>();

  const article = (id: number, headline: string, related: string) => ({
    category: 'top news',
    datetime: Math.floor(Date.now() / 1000) - 120,
    headline,
    id,
    image: '',
    related,
    source: 'Example Wire',
    summary: `Resumen de ${headline}.`,
    url: `https://news.example.com/${id}`,
  });

  const stubFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const key =
      path === '/calendar/earnings'
        ? `${path}?from=${url.searchParams.get('from')}&to=${url.searchParams.get('to')}`
        : `${path}?${url.searchParams.get('category') ? `category=${url.searchParams.get('category')}` : `symbol=${url.searchParams.get('symbol')}`}`;
    probe.requests.push(key);
    const token = new Headers(init?.headers).get('x-finnhub-token');
    if (token) probe.tokens.add(token);
    let body: unknown = {};
    if (path === '/news') {
      const category = url.searchParams.get('category') ?? '';
      body = [article(8000 + probe.requests.length, `Noticia ${category}`, '')];
    } else if (path === '/calendar/earnings') {
      // Un evento a tres días vista: cae en el trozo que lo contiene (el cliente filtra por rango).
      const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      body = {
        earningsCalendar: [
          {
            date,
            epsActual: null,
            epsEstimate: 1.1,
            hour: 'amc',
            quarter: 4,
            revenueActual: null,
            revenueEstimate: 5e9,
            symbol: 'ZZWIRE',
            year: 2026,
          },
        ],
      };
    } else if (path === '/company-news') {
      const symbol = url.searchParams.get('symbol') ?? '';
      body = [article(9000, `Noticia de ${symbol}`, symbol)];
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  class CountingFinnhubClient extends actual.FinnhubClient {
    constructor(options: ConstructorParameters<typeof actual.FinnhubClient>[0]) {
      super({ ...options, fetch: stubFetch as typeof fetch });
      probe.instances.push(this);
    }
  }
  return { ...actual, FinnhubClient: CountingFinnhubClient };
});

/**
 * Solo lo necesario para las noticias y los fundamentales (sin proveedores de mercado ni sondeos). La
 * conexión de BullMQ es la misma que configura `JobsModule` en el worker.
 */
@Module({
  imports: [
    ClockModule,
    AppConfigModule,
    PrismaModule,
    RedisModule,
    BullModule.forRootAsync({
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig) => ({ connection: parseRedisUrl(config.redisUrl) }),
    }),
    FundamentalsModule,
    NewsModule,
    EarningsCalendarModule,
  ],
})
class NewsTestRootModule {}

const FAKE_KEY = 'fh_wiring_test_KEY_5521';

let app: INestApplicationContext;
let prisma: PrismaService;
let redis: Redis;
let queue: Queue;
let calendarQueue: Queue;
let closed = false;

const statusOf = async (symbol: string) =>
  (
    await prisma.$queryRawUnsafe<Array<{ status: string; message: string | null }>>(
      `SELECT s.status::text, s.message FROM news_status s
       JOIN instruments i ON i.id = s.instrument_id WHERE i.symbol = $1`,
      symbol,
    )
  )[0];

const feedStatuses = async () =>
  prisma.$queryRawUnsafe<Array<{ category: string; status: string }>>(
    `SELECT category::text, status::text FROM news_feeds ORDER BY category::text`,
  );

beforeAll(async () => {
  prisma = createPrisma();
  redis = createRedis();
  await resetDatabase(prisma);
  await resetRedis(redis);
  await prisma.$executeRawUnsafe(`
    INSERT INTO instruments (symbol, name, exchange, type, currency, is_tracked) VALUES
      ('AAPL', 'Apple Inc.', 'NASDAQ', 'stock', 'USD', false)`);

  // Una clave falsa (el `.env` de la raíz no se usa: lo definido en el proceso manda) y sin SEC.
  process.env.FINNHUB_API_KEY = FAKE_KEY;
  process.env.SEC_USER_AGENT = '';
  // Red cerrada: cualquier cosa que llame al `fetch` global (en lugar del del cliente) falla.
  vi.stubGlobal('fetch', async () => {
    throw new Error('Sin red en las pruebas de integración');
  });

  app = await NestFactory.createApplicationContext(NewsTestRootModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });
  queue = app.get<Queue>(getQueueToken(NEWS_QUEUE), { strict: false });
  calendarQueue = app.get<Queue>(getQueueToken(EARNINGS_CALENDAR_QUEUE), { strict: false });
});

afterAll(async () => {
  if (!closed) await app?.close();
  vi.unstubAllGlobals();
  delete process.env.FINNHUB_API_KEY;
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

describe('noticias dentro del contenedor de Nest, con clave de Finnhub', () => {
  it('hay UN solo cliente de Finnhub y lo comparten los fundamentales y las noticias', () => {
    expect(probe.instances).toHaveLength(1);
    const shared = app.get(FINNHUB_SOURCE, { strict: false });
    expect(shared).toBe(probe.instances[0]);
    expect(app.get(NEWS_SOURCE, { strict: false })).toBe(shared);
    expect(app.get(EARNINGS_CALENDAR_SOURCE, { strict: false })).toBe(shared);
  });

  it('al arrancar descarga las cuatro categorías con ese cliente y con la clave en la cabecera', async () => {
    await waitFor('categorías generales', async () => {
      const feeds = await feedStatuses();
      return (feeds.length === 4 && feeds.every((feed) => feed.status === 'ready')) || undefined;
    });

    expect(feeds(probe.requests)).toEqual(
      expect.arrayContaining(NEWS_FEED_CATEGORIES.map((category) => `/news?category=${category}`)),
    );
    expect([...probe.tokens]).toEqual([FAKE_KEY]);
    expect(probe.instances).toHaveLength(1);
  });

  it('registra el job periódico de las categorías en la cola `news`, sin lanzarlo', async () => {
    const schedulers = await queue.getJobSchedulers();

    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({
      key: 'news-feeds',
      name: 'news-feeds',
      every: NEWS_FEEDS_EVERY_MS,
    });
    expect(queue.name).toBe('news');
    expect(await queue.getDelayedCount()).toBe(1);
  });

  it('escucha el canal de solicitudes CON el sufijo del índice, y una solicitud de la API llega a ready', async () => {
    expect(app.get(REDIS_CHANNELS, { strict: false })).toEqual(TEST_CHANNELS);
    expect(TEST_CHANNELS.newsRequest).toBe('news-request:db1');
    expect(await redis.pubsub('CHANNELS', '*:db1')).toContain('news-request:db1');

    // Lo que hace la API: escribe la solicitud en la BD y avisa por el canal del índice 1.
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, requested_at)
       SELECT id, 'pending', now() - interval '1 second' FROM instruments WHERE symbol = 'AAPL'`,
    );
    await redis.publish(
      TEST_CHANNELS.newsRequest,
      JSON.stringify({ symbol: 'AAPL', at: new Date().toISOString() }),
    );
    await waitFor(
      'AAPL ready',
      async () => (await statusOf('AAPL'))?.status === 'ready' || undefined,
    );

    expect(probe.requests).toContain('/company-news?symbol=AAPL');
    expect(probe.instances).toHaveLength(1);
    // Ningún mensaje de estado lleva la clave.
    expect(
      JSON.stringify(await prisma.$queryRawUnsafe('SELECT message FROM news_status')),
    ).not.toContain(FAKE_KEY);
  });

  it('el calendario de resultados se descarga con ese mismo cliente y registra su job periódico en su cola', async () => {
    await waitFor('calendario listo', async () => {
      const rows = await prisma.$queryRawUnsafe<Array<{ status: string }>>(
        `SELECT status::text FROM earnings_calendar_sync WHERE id = 1`,
      );
      return rows[0]?.status === 'ready' || undefined;
    });

    // Nueve trozos de 14 días (la ventana de hace 21 días a dentro de 91), con la clave en la cabecera.
    expect(
      probe.requests.filter((request) => request.startsWith('/calendar/earnings')),
    ).toHaveLength(9);
    expect([...probe.tokens]).toEqual([FAKE_KEY]);
    expect(probe.instances).toHaveLength(1);
    expect(
      await prisma.$queryRawUnsafe(`SELECT symbol FROM earnings_calendar ORDER BY symbol`),
    ).toEqual([{ symbol: 'ZZWIRE' }]);

    const schedulers = await calendarQueue.getJobSchedulers();
    expect(calendarQueue.name).toBe('earnings-calendar');
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({
      key: 'earnings-calendar-sync',
      name: 'earnings-calendar-sync',
      every: EARNINGS_CALENDAR_EVERY_MS,
    });
    expect(await calendarQueue.getDelayedCount()).toBe(1);
  });

  it('se apaga limpiamente: cierra la suscripción del canal, la cola y Redis', async () => {
    const client = app.get<Redis>(REDIS_CLIENT, { strict: false });
    expect(client.status).toBe('ready');

    const started = Date.now();
    await app.close();
    closed = true;

    expect(Date.now() - started).toBeLessThan(20_000);
    expect(client.status).toBe('end');
    expect((await queue.client).status).toBe('end');
    expect((await calendarQueue.client).status).toBe('end');
    expect(await redis.pubsub('CHANNELS', 'news-request:db1')).toEqual([]);
  });
});

/** Las peticiones de noticias de generales (`/news?category=...`). */
function feeds(requests: string[]): string[] {
  return requests.filter((request) => request.startsWith('/news?'));
}
