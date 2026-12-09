import { FundamentalsError } from '@invertir/fundamentals';
import { NEWS_FEED_CATEGORIES, type NewsRequest } from '@invertir/shared';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { NEWS_JOB_NAMES } from '../../src/constants';
import {
  MSG_AUTH,
  MSG_GENERIC,
  MSG_NO_COMPANY_NEWS,
  MSG_NO_KEY,
  MSG_NO_PLAN,
} from '../../src/news/messages';
import { NewsFeedsRunner } from '../../src/news/news-feeds';
import { NewsLoader } from '../../src/news/news-loader';
import { NewsStartup } from '../../src/news/news-startup';
import { PrismaNewsStore } from '../../src/news/news.store';
import { NewsProcessor } from '../../src/news/news.processor';
import {
  BullNewsQueue,
  NEWS_FEEDS_EVERY_MS,
  NEWS_FEEDS_SCHEDULER_ID,
  NEWS_JOB_OPTIONS,
} from '../../src/news/queue-port';
import { NewsRequestWatcher } from '../../src/news/request-watcher';
import type { NewsSource } from '../../src/news/sources';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { RedisChannelSubscription } from '../../src/redis/channel-subscription';
import { parseRedisUrl } from '../../src/redis/redis-options';
import { recordingLogger, type RecordingLogger } from '../helpers/fakes';
import {
  article,
  articles,
  createNewsStub,
  FakeNewsSource,
  NEWS_NOW,
  NEWS_TEST_API_KEY,
} from '../helpers/news';
import { TEST_CHANNELS, TEST_REDIS_URL } from './constants';
import { createPrisma, createRedis, resetDatabase, resetRedis, waitFor } from './helpers';

/**
 * Las noticias de extremo a extremo: BD `invertir_test_worker`, Redis índice 1, BullMQ real, el
 * vigilante de solicitudes con su suscripción real al canal CON SUFIJO (`news-request:db1`) y, según
 * el caso, el cliente REAL de Finnhub alimentado por las fixtures de `packages/fundamentals` o una
 * fuente programable. Nunca la red: ningún cliente sale de este proceso.
 *
 * Cada test arranca su propio "worker" (cola, vigilante y procesador) y lo apaga al terminar; un
 * "reinicio" es apagarlo y arrancar otro sobre la misma BD y la misma cola. El reloj es propio y fijo
 * (las fixtures son de diciembre de 2026 y la retención es de 30 días).
 */
const QUEUE = 'news-integration-test';
const connection = parseRedisUrl(TEST_REDIS_URL);
const MINUTE = 60_000;
const DAY_MS = 86_400_000;

const clock = { current: NEWS_NOW };
const now = () => clock.current;
const noSleep = async () => undefined;

let prisma: PrismaService;
let redis: Redis;
let queue: Queue;
let store: PrismaNewsStore;
let port: BullNewsQueue;
let pipeline: Pipeline | undefined;
let loggers: RecordingLogger[] = [];
/** Todo lo que se registró en todas las pruebas de este archivo (para la comprobación final). */
const everLogged: string[] = [];

interface Pipeline {
  logger: RecordingLogger;
  stop(): Promise<void>;
}

/**
 * Arranca lo que arranca el worker con las noticias: el arranque (`NewsStartup`), el procesador de la
 * cola (el MISMO `NewsProcessor` de producción) y el vigilante de solicitudes. `source = null` es un
 * worker sin `FINNHUB_API_KEY`.
 */
async function startPipeline(source: NewsSource | null): Promise<Pipeline> {
  const logger = recordingLogger();
  loggers.push(logger);
  const deps = { store, source, logger, now, sleep: noSleep };
  const processor = new NewsProcessor(new NewsLoader(deps), new NewsFeedsRunner(deps));
  const worker = new Worker(QUEUE, (job: Job) => processor.process(job), {
    connection,
    concurrency: 1,
  });
  // Cerrar un worker de BullMQ antes de que termine de conectar deja promesas rechazadas sin
  // atender ("Connection is closed"): los tests que reinician enseguida esperan a que esté listo.
  await worker.waitUntilReady();
  await new NewsStartup({ store, queue: port, hasKey: source !== null, logger, now }).run();
  const watcher = new NewsRequestWatcher({
    subscription: new RedisChannelSubscription(
      TEST_REDIS_URL,
      TEST_CHANNELS.newsRequest,
      'worker-news-test',
    ),
    store,
    queue: port,
    logger,
    now,
    pollMs: 400, // la recogida de la BD, mucho más a menudo que cada minuto
  });
  await watcher.start();
  const started: Pipeline = {
    logger,
    async stop() {
      await watcher.stop();
      await worker.close();
    },
  };
  pipeline = started;
  return started;
}

/** Una "reiniciada": apaga el worker actual y arranca otro con la misma BD y la misma cola. */
async function restart(source: NewsSource | null): Promise<Pipeline> {
  await pipeline?.stop();
  pipeline = undefined;
  return startPipeline(source);
}

async function rows<T>(sql: string, ...params: unknown[]): Promise<T[]> {
  return prisma.$queryRawUnsafe<T[]>(sql, ...params);
}

const count = async (table: string, where = 'true'): Promise<number> =>
  (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0]!.n;

const idOf = async (symbol: string): Promise<number> =>
  (await rows<{ id: number }>('SELECT id FROM instruments WHERE symbol = $1', symbol))[0]!.id;

const statusOf = async (symbol: string) =>
  (
    await rows<{
      status: string;
      message: string | null;
      requested_at: Date | null;
      fetched_at: Date | null;
    }>(
      `SELECT s.status::text, s.message, s.requested_at, s.fetched_at
       FROM news_status s JOIN instruments i ON i.id = s.instrument_id WHERE i.symbol = $1`,
      symbol,
    )
  )[0];

const feedOf = async (category: string) =>
  (
    await rows<{ status: string; message: string | null; fetched_at: Date | null }>(
      `SELECT status::text, message, fetched_at FROM news_feeds WHERE category = $1::news_category`,
      category,
    )
  )[0];

const categoryOf = async (providerId: number) =>
  (
    await rows<{ category: string }>(
      `SELECT category::text FROM news_articles WHERE provider_id = $1`,
      providerId,
    )
  )[0]?.category;

const linksOf = async (providerId: number): Promise<string[]> =>
  (
    await rows<{ symbol: string }>(
      `SELECT i.symbol FROM news_instruments ni
       JOIN news_articles a ON a.id = ni.article_id
       JOIN instruments i ON i.id = ni.instrument_id
       WHERE a.provider_id = $1 ORDER BY i.symbol`,
      providerId,
    )
  ).map((row) => row.symbol);

/** Lo que hace la API al pedir la descarga: `requested_at` (y `pending` si no estaba ready o loading). */
async function apiRequest(symbol: string): Promise<void> {
  const id = await idOf(symbol);
  await prisma.$executeRawUnsafe(
    `INSERT INTO news_status (instrument_id, status, requested_at, updated_at)
     VALUES ($1, 'pending', $2, $2)
     ON CONFLICT (instrument_id) DO UPDATE SET
       requested_at = $2,
       status = CASE WHEN news_status.status IN ('ready', 'loading') THEN news_status.status
                     ELSE 'pending'::news_state END`,
    id,
    new Date(clock.current.getTime() - 1000),
  );
}

/** Lo que hace la API tras escribir la BD: avisar por el canal (con sufijo) del índice 1. */
async function publish(message: unknown): Promise<void> {
  const raw = typeof message === 'string' ? message : JSON.stringify(message);
  await redis.publish(TEST_CHANNELS.newsRequest, raw);
}

const request = (symbol: string): NewsRequest => ({ symbol, at: clock.current.toISOString() });

const isReady = (symbol: string) => async () =>
  (await statusOf(symbol))?.status === 'ready' || undefined;

const feedsReady = async () => {
  for (const category of NEWS_FEED_CATEGORIES) {
    if ((await feedOf(category))?.status !== 'ready') return undefined;
  }
  return true;
};

/** Espera a que no queden jobs esperando ni en curso (los de reintento y el periódico siguen "delayed"). */
async function idle(): Promise<void> {
  await waitFor('cola de noticias sin jobs esperando ni en curso', async () => {
    const counts = await queue.getJobCounts('wait', 'active', 'prioritized');
    return Object.values(counts).every((n) => n === 0) || undefined;
  });
}

const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  // Los canales de las pruebas llevan el sufijo del índice: nunca publicamos ni escuchamos sin él.
  expect(TEST_CHANNELS.newsRequest).toBe('news-request:db1');
  prisma = createPrisma();
  redis = createRedis();
  await resetDatabase(prisma);
  await resetRedis(redis);
  store = new PrismaNewsStore(prisma);
  queue = new Queue(QUEUE, { connection });
  // Backoff corto para no esperar los 5 s de producción (los valores reales se comprueban en
  // news-queue.integration.test.ts).
  port = new BullNewsQueue(queue, {
    ...NEWS_JOB_OPTIONS,
    backoff: { type: 'exponential', delay: 100 },
  });
});

afterAll(async () => {
  await pipeline?.stop();
  await queue.obliterate({ force: true });
  await queue.close();
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

beforeEach(async () => {
  clock.current = NEWS_NOW;
  loggers = [];
  await queue.obliterate({ force: true });
  await resetDatabase(prisma);
  await prisma.$executeRawUnsafe(`
    INSERT INTO instruments (symbol, name, exchange, type, currency, is_tracked) VALUES
      ('AAPL', 'Apple Inc.', 'NASDAQ', 'stock', 'USD', false),
      ('MSFT', 'Microsoft', 'NASDAQ', 'stock', 'USD', false),
      ('SPY', 'SPDR S&P 500', 'NYSE', 'etf', 'USD', false),
      ('BTC/USD', 'Bitcoin', 'Coinbase', 'crypto', 'USD', false),
      ('CSPX.L', 'iShares Core S&P 500', 'LSE', 'etf', 'USD', false)`);
});

afterEach(async () => {
  await pipeline?.stop();
  pipeline = undefined;
  everLogged.push(...loggers.flatMap((logger) => logger.messages.map((item) => item.message)));
});

describe('descarga de las noticias de un valor', () => {
  it('una solicitud (BD + aviso) termina ready con las noticias del cliente REAL de Finnhub', async () => {
    const stub = createNewsStub({ now: () => clock.current.getTime() });
    const expected = await createNewsStub().client.getCompanyNews('AAPL', {
      from: new Date(NEWS_NOW.getTime() - 30 * DAY_MS),
      to: new Date(NEWS_NOW.getTime() + DAY_MS),
    });
    expect(expected.length).toBeGreaterThan(3);
    const { logger } = await startPipeline(stub.client);
    await waitFor('categorías generales', feedsReady);

    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor('AAPL ready', isReady('AAPL'));

    expect(await statusOf('AAPL')).toMatchObject({
      status: 'ready',
      message: null,
      requested_at: null,
      fetched_at: NEWS_NOW,
    });
    expect(await count('news_articles', `category = 'company'`)).toBe(expected.length);
    expect(await count('news_instruments', `instrument_id = ${await idOf('AAPL')}`)).toBe(
      expected.length,
    );
    expect(stub.calls).toContain('/company-news?symbol=AAPL');
    expect(logger.text('log')).toContain(
      `AAPL: ${expected.length} noticias, ${expected.length} nuevas`,
    );
    // La clave solo viaja en la cabecera del cliente: ni en la BD ni en los logs.
    expect([...stub.tokens]).toEqual([NEWS_TEST_API_KEY]);
    expect(JSON.stringify(logger.messages)).not.toContain(NEWS_TEST_API_KEY);
  });

  it('un aviso perdido (sin publicar) se recoge de la BD por la recogida periódica', async () => {
    const source = new FakeNewsSource().setCompany('AAPL', articles(1, 3));
    await startPipeline(source);

    await apiRequest('AAPL'); // sin aviso por Redis

    await waitFor('AAPL ready', isReady('AAPL'));
    expect(await count('news_articles')).toBe(3);
  });

  it('una solicitud que ya estaba pendiente cuando el worker estaba parado se atiende al arrancar', async () => {
    const source = new FakeNewsSource().setCompany('AAPL', articles(1, 2));
    await apiRequest('AAPL');

    await startPipeline(source);

    await waitFor('AAPL ready', isReady('AAPL'));
    expect(source.companyCallsOf('AAPL')).toBe(1);
  });

  it('un aviso repetido de una solicitud ya atendida no vuelve a descargar', async () => {
    const source = new FakeNewsSource().setCompany('AAPL', articles(1, 2));
    await startPipeline(source);
    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor('AAPL ready', isReady('AAPL'));

    await publish(request('AAPL'));
    await publish(request('AAPL'));
    await sleepMs(1500); // varias recogidas de la BD (cada 0,4 s)

    expect(source.companyCallsOf('AAPL')).toBe(1);
  });

  it('una lista vacía pasajera: se pregunta otra vez y se guardan las noticias que lleguen', async () => {
    const source = new FakeNewsSource().setCompany('AAPL', [], articles(1, 3));
    await startPipeline(source);

    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor('AAPL ready', isReady('AAPL'));

    expect(source.companyCallsOf('AAPL')).toBe(2);
    expect(await count('news_articles')).toBe(3);
  });

  it('si la lista sigue vacía queda ready con cero noticias, y no se borra lo que había', async () => {
    const source = new FakeNewsSource();
    await startPipeline(source);
    const first = new FakeNewsSource().setCompany('AAPL', articles(1, 3));
    await restart(first);
    await apiRequest('AAPL');
    await waitFor('AAPL ready', isReady('AAPL'));
    expect(await count('news_articles')).toBe(3);

    // Pasa tiempo y Finnhub responde con una lista vacía, dos veces.
    await restart(source);
    clock.current = new Date(NEWS_NOW.getTime() + 2 * MINUTE);
    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor('refresco con lista vacía', async () => {
      const status = await statusOf('AAPL');
      return (
        (status?.fetched_at?.getTime() === clock.current.getTime() &&
          status.requested_at === null) ||
        undefined
      );
    });

    expect(source.companyCallsOf('AAPL')).toBe(2);
    expect((await statusOf('AAPL'))?.status).toBe('ready');
    expect(await count('news_articles')).toBe(3);
    expect(await count('news_instruments', `instrument_id = ${await idOf('AAPL')}`)).toBe(3);
  });

  it('una noticia compartida por AAPL y MSFT es UNA fila con DOS enlaces', async () => {
    const source = new FakeNewsSource()
      .setCompany('AAPL', [article(1), article(2)])
      .setCompany('MSFT', [article(2), article(3)]);
    await startPipeline(source);

    await apiRequest('AAPL');
    await apiRequest('MSFT');
    await publish(request('AAPL'));
    await publish(request('MSFT'));
    await waitFor('AAPL y MSFT ready', async () =>
      (await isReady('AAPL')()) && (await isReady('MSFT')()) ? true : undefined,
    );

    expect(await count('news_articles')).toBe(3);
    expect(await linksOf(2)).toEqual(['AAPL', 'MSFT']);
    expect(await linksOf(1)).toEqual(['AAPL']);
    expect(await linksOf(3)).toEqual(['MSFT']);
  });

  it('una solicitud que llega durante la descarga no se pierde: se descarga otra vez', async () => {
    const source = new FakeNewsSource().setCompany('AAPL', articles(1, 2));
    const id = await idOf('AAPL');
    let first = true;
    source.onCompanyCall = async () => {
      if (!first) return;
      first = false;
      // La API vuelve a pedirlo mientras se descarga (requested_at posterior al inicio)...
      await prisma.$executeRawUnsafe(
        `UPDATE news_status SET requested_at = $2 WHERE instrument_id = $1`,
        id,
        new Date(clock.current.getTime() + 1000),
      );
      // ...y pasa el tiempo para que la segunda descarga empiece después de esa solicitud.
      clock.current = new Date(clock.current.getTime() + 5000);
    };
    await startPipeline(source);

    await apiRequest('AAPL');
    await publish(request('AAPL'));

    await waitFor('segunda descarga', async () => {
      const status = await statusOf('AAPL');
      return (source.companyCallsOf('AAPL') === 2 && status?.requested_at === null) || undefined;
    });
    expect((await statusOf('AAPL'))?.status).toBe('ready');
  });

  it('una noticia company pasa a general si la trae una categoría general, y no al revés', async () => {
    const source = new FakeNewsSource()
      .setCompany('AAPL', [article(1), article(2)])
      .setMarket('general', [article(1), article(5)])
      .setMarket('crypto', [article(6)])
      .setMarket('forex', [article(7)])
      .setMarket('merger', [article(8)]);
    await startPipeline(source);
    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor('AAPL ready', isReady('AAPL'));
    await waitFor('categorías generales', feedsReady);

    expect(await categoryOf(1)).toBe('general'); // estaba como company y la trae la categoría general
    expect(await categoryOf(2)).toBe('company');
    expect(await linksOf(1)).toEqual(['AAPL']); // el enlace se conserva

    // Otra descarga del valor: la 1 sigue siendo general.
    clock.current = new Date(NEWS_NOW.getTime() + 2 * MINUTE);
    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor('refresco de AAPL', async () => {
      const status = await statusOf('AAPL');
      return (
        (status?.fetched_at?.getTime() === clock.current.getTime() &&
          status.requested_at === null) ||
        undefined
      );
    });
    expect(await categoryOf(1)).toBe('general');
  });
});

describe('qué valores no se descargan', () => {
  it('BTC/USD y CSPX.L terminan unavailable sin pedir nada a Finnhub; un símbolo desconocido no hace nada', async () => {
    const source = new FakeNewsSource();
    await startPipeline(source);
    await idle();
    const before = source.companyCalls.length;
    await apiRequest('BTC/USD');
    await apiRequest('CSPX.L');

    await publish(request('BTC/USD'));
    await publish(request('CSPX.L'));
    await publish(request('ZZZZ')); // no existe
    await waitFor('BTC/USD y CSPX.L unavailable', async () =>
      (await statusOf('BTC/USD'))?.status === 'unavailable' &&
      (await statusOf('CSPX.L'))?.status === 'unavailable'
        ? true
        : undefined,
    );

    expect(await statusOf('BTC/USD')).toMatchObject({
      message: MSG_NO_COMPANY_NEWS,
      requested_at: null,
    });
    expect((await statusOf('CSPX.L'))?.message).toBe(MSG_NO_COMPANY_NEWS);
    expect(source.companyCalls.length).toBe(before);
    expect(await count('news_status')).toBe(2); // el desconocido no crea filas
    expect(await queue.getFailedCount()).toBe(0);
  });

  it('un aviso con basura se ignora y el worker sigue atendiendo', async () => {
    const source = new FakeNewsSource().setCompany('AAPL', articles(1, 2));
    const { logger } = await startPipeline(source);

    for (const garbage of [
      'esto no es json',
      '[]',
      'null',
      JSON.stringify({ symbol: 5, at: 'x' }),
      JSON.stringify({ at: NEWS_NOW.toISOString() }),
      JSON.stringify({ symbol: 'no es un símbolo!!', at: 'x' }),
    ]) {
      await publish(garbage);
    }
    await waitFor('avisos ignorados', async () =>
      logger.messages.filter((item) => item.message.includes('formato no válido')).length === 6
        ? true
        : undefined,
    );
    expect(await queue.getFailedCount()).toBe(0);

    // Sigue funcionando.
    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor('AAPL ready', isReady('AAPL'));
  });
});

describe('fallos de la descarga de un valor', () => {
  it('plan (403): unavailable al primer intento, sin reintentos y con el mensaje del plan gratuito', async () => {
    const source = new FakeNewsSource().setCompany(
      'AAPL',
      new FundamentalsError('plan', 'https://finnhub.io/api/v1/company-news?token=SECRET', {
        status: 403,
      }),
    );
    const { logger } = await startPipeline(source);

    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor(
      'AAPL unavailable',
      async () => (await statusOf('AAPL'))?.status === 'unavailable' || undefined,
    );

    expect(await statusOf('AAPL')).toMatchObject({ message: MSG_NO_PLAN, requested_at: null });
    expect(source.companyCallsOf('AAPL')).toBe(1);
    expect(MSG_NO_PLAN).toBe('Finnhub no da noticias de este valor con el plan gratuito.');
    expect(JSON.stringify(logger.messages)).not.toContain('SECRET');
  });

  it('auth: error que dice que la clave no es válida', async () => {
    const source = new FakeNewsSource().setCompany(
      'AAPL',
      new FundamentalsError('auth', 'x', { status: 401 }),
    );
    await startPipeline(source);

    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor(
      'AAPL error',
      async () => (await statusOf('AAPL'))?.status === 'error' || undefined,
    );

    expect((await statusOf('AAPL'))?.message).toBe(MSG_AUTH);
    expect(source.companyCallsOf('AAPL')).toBe(1);
  });

  it('un fallo transitorio se reintenta 3 veces y queda en error con el mensaje genérico', async () => {
    const source = new FakeNewsSource().setCompany('AAPL', new FundamentalsError('network', 'x'));
    await startPipeline(source);

    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor(
      'AAPL error',
      async () => (await statusOf('AAPL'))?.status === 'error' || undefined,
    );

    expect(source.companyCallsOf('AAPL')).toBe(3);
    expect(await statusOf('AAPL')).toMatchObject({ message: MSG_GENERIC, requested_at: null });
    // El job ya terminó: el símbolo queda libre para otra solicitud.
    await idle();
    expect(await queue.getJob('news-load-AAPL')).toBeUndefined();
  });

  it('un fallo transitorio que se arregla en el reintento termina ready', async () => {
    const source = new FakeNewsSource().setCompany(
      'AAPL',
      new FundamentalsError('network', 'x'),
      articles(1, 2),
    );
    await startPipeline(source);

    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor('AAPL ready', isReady('AAPL'));

    expect(source.companyCallsOf('AAPL')).toBe(2);
    expect((await statusOf('AAPL'))?.message).toBeNull();
  });

  it('un fallo definitivo conserva el fetched_at y las noticias de la última descarga buena', async () => {
    const good = new FakeNewsSource().setCompany('AAPL', articles(1, 3));
    await startPipeline(good);
    await apiRequest('AAPL');
    await waitFor('AAPL ready', isReady('AAPL'));
    const before = (await statusOf('AAPL'))!;

    const bad = new FakeNewsSource().setCompany('AAPL', new FundamentalsError('plan', 'x'));
    await restart(bad);
    clock.current = new Date(NEWS_NOW.getTime() + 5 * MINUTE);
    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor(
      'AAPL unavailable',
      async () => (await statusOf('AAPL'))?.status === 'unavailable' || undefined,
    );

    expect((await statusOf('AAPL'))?.fetched_at).toEqual(before.fetched_at);
    expect(await count('news_articles')).toBe(3);
  });
});

describe('loading atascado', () => {
  async function stick(symbol: string, updatedAgoMs: number): Promise<void> {
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, updated_at) VALUES ($1, 'loading', $2)`,
      await idOf(symbol),
      new Date(clock.current.getTime() - updatedAgoMs),
    );
  }

  it('al arrancar se recuperan todos, sea cual sea su antigüedad', async () => {
    await stick('AAPL', 20 * MINUTE);
    await stick('MSFT', 5_000);
    const source = new FakeNewsSource()
      .setCompany('AAPL', articles(1, 2))
      .setCompany('MSFT', articles(10, 2));

    const { logger } = await startPipeline(source);

    await waitFor('AAPL y MSFT ready', async () =>
      (await isReady('AAPL')()) && (await isReady('MSFT')()) ? true : undefined,
    );
    expect(logger.text('warn')).toContain('AAPL: las noticias estaban cargándose');
  });

  it('con el worker en marcha, solo se recuperan los de más de 3 minutos', async () => {
    const source = new FakeNewsSource()
      .setCompany('AAPL', articles(1, 2))
      .setCompany('MSFT', articles(10, 2));
    await startPipeline(source);
    await idle();

    await stick('AAPL', 5 * MINUTE);
    await stick('MSFT', 30_000);
    await waitFor('AAPL recuperado', isReady('AAPL'));
    await sleepMs(1000);

    expect(source.companyCallsOf('MSFT')).toBe(0);
    expect((await statusOf('MSFT'))?.status).toBe('loading');
  });
});

describe('categorías generales', () => {
  it('descarga las cuatro categorías al arrancar con el cliente real y deja ready con fetched_at', async () => {
    const stub = createNewsStub({ now: () => clock.current.getTime() });

    const { logger } = await startPipeline(stub.client);
    await waitFor('categorías generales', feedsReady);

    for (const category of NEWS_FEED_CATEGORIES) {
      expect(await feedOf(category)).toMatchObject({
        status: 'ready',
        message: null,
        fetched_at: NEWS_NOW,
      });
    }
    expect(await count('news_articles', `category = 'general'`)).toBeGreaterThan(5);
    expect(await count('news_articles', `category = 'crypto'`)).toBeGreaterThan(2);
    expect(await count('news_instruments')).toBe(0);
    // Una sola línea del resumen de la pasada.
    expect(
      logger
        .text('log')
        .split('\n')
        .filter((line) => line.startsWith('Noticias generales:')),
    ).toHaveLength(1);
    expect(JSON.stringify(logger.messages)).not.toContain(NEWS_TEST_API_KEY);
  });

  it('un reinicio no repite las peticiones de las categorías al día', async () => {
    const stub = createNewsStub({ now: () => clock.current.getTime() });
    await startPipeline(stub.client);
    await waitFor('categorías generales', feedsReady);
    await idle();
    const requests = stub.calls.length;
    expect(requests).toBeGreaterThanOrEqual(4);

    clock.current = new Date(NEWS_NOW.getTime() + MINUTE);
    await restart(stub.client); // el arranque encola otra pasada: debe descartar las categorías al día
    await idle();
    await sleepMs(500);

    expect(stub.calls.length).toBe(requests);
  });

  it('pasados 10 minutos, una pasada nueva vuelve a pedirlas', async () => {
    const stub = createNewsStub({ now: () => clock.current.getTime() });
    await startPipeline(stub.client);
    await waitFor('categorías generales', feedsReady);
    await idle();
    const requests = stub.calls.length;

    clock.current = new Date(NEWS_NOW.getTime() + 10 * MINUTE);
    await restart(stub.client);
    await waitFor('segunda pasada', async () => (stub.calls.length > requests ? true : undefined));
    await idle();

    expect(stub.calls.length).toBeGreaterThanOrEqual(requests + 4);
  });

  it('una categoría que falla se reintenta sola, y solo ella', async () => {
    const source = new FakeNewsSource()
      .setMarket('general', articles(1, 2))
      .setMarket('crypto', new FundamentalsError('network', 'x'), articles(10, 2))
      .setMarket('forex', articles(20, 2))
      .setMarket('merger', articles(30, 2));
    const { logger } = await startPipeline(source);

    await waitFor('categorías generales', feedsReady);

    expect(source.marketCalls.slice().sort()).toEqual([
      'crypto',
      'crypto',
      'forex',
      'general',
      'merger',
    ]);
    expect(await count('news_articles')).toBe(8);
    expect(logger.text('warn')).toContain('Noticias crypto: la descarga falló (intento 1 de 3');
  });

  it('una lista vacía pasajera en una categoría se pregunta otra vez', async () => {
    const source = new FakeNewsSource()
      .setMarket('general', [], articles(1, 3))
      .setMarket('crypto', articles(10, 1))
      .setMarket('forex', articles(20, 1))
      .setMarket('merger', articles(30, 1));
    await startPipeline(source);

    await waitFor('categorías generales', feedsReady);

    expect(source.marketCallsOf('general')).toBe(2);
    expect(await count('news_articles', `category = 'general'`)).toBe(3);
  });

  it('una categoría fuera del plan queda unavailable y las demás siguen', async () => {
    const source = new FakeNewsSource()
      .setMarket('general', articles(1, 2))
      .setMarket('crypto', articles(10, 1))
      .setMarket('forex', articles(20, 1))
      .setMarket('merger', new FundamentalsError('plan', 'x', { status: 403 }));
    await startPipeline(source);

    await waitFor(
      'merger unavailable',
      async () => (await feedOf('merger'))?.status === 'unavailable' || undefined,
    );
    await waitFor('las otras listas', async () =>
      (await feedOf('forex'))?.status === 'ready' ? true : undefined,
    );

    expect((await feedOf('merger'))?.message).toBe(
      'Finnhub no da noticias de esta categoría con el plan gratuito.',
    );
    expect(source.marketCallsOf('merger')).toBe(1);
  });

  it('al final de cada pasada borra lo anterior a 30 días y los enlaces caen en cascada', async () => {
    const aaplId = await idOf('AAPL');
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_articles (provider_id, category, headline, source, url, published_at) VALUES
         (900, 'company', 'Vieja', 'S', 'https://a.example/900', $1),
         (901, 'general', 'Reciente', 'S', 'https://a.example/901', $2)`,
      new Date(NEWS_NOW.getTime() - 31 * DAY_MS),
      new Date(NEWS_NOW.getTime() - DAY_MS),
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_instruments (instrument_id, article_id)
       SELECT $1, id FROM news_articles WHERE provider_id IN (900, 901)`,
      aaplId,
    );
    const source = new FakeNewsSource()
      .setMarket('general', [article(1)])
      .setMarket('crypto', [article(2)])
      .setMarket('forex', [article(3)])
      .setMarket('merger', [article(4)]);

    const { logger } = await startPipeline(source);
    await waitFor('categorías generales', feedsReady);
    await waitFor('retención', async () =>
      (await count('news_articles', 'provider_id = 900')) === 0 ? true : undefined,
    );

    expect(await count('news_articles', 'provider_id = 901')).toBe(1);
    expect(await count('news_instruments', `instrument_id = ${aaplId}`)).toBe(1);
    expect(logger.text('log')).toContain('1 antiguas borradas');
  });

  it('registra el job periódico UNA vez, con la primera ejecución diferida, y un reinicio no lo toca ni lanza otro', async () => {
    const source = new FakeNewsSource()
      .setMarket('general', articles(1, 1))
      .setMarket('crypto', articles(10, 1))
      .setMarket('forex', articles(20, 1))
      .setMarket('merger', articles(30, 1));
    await startPipeline(source);
    await waitFor('categorías generales', feedsReady);
    await idle();

    const first = await queue.getJobSchedulers();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      key: NEWS_FEEDS_SCHEDULER_ID,
      name: NEWS_JOB_NAMES.feeds,
      every: NEWS_FEEDS_EVERY_MS,
    });
    expect(NEWS_FEEDS_EVERY_MS).toBe(10 * MINUTE);
    // No se lanza al registrarlo: espera a su hora (10 minutos).
    const delayed = await queue.getDelayed();
    expect(delayed).toHaveLength(1);
    expect(delayed[0]!.opts.delay).toBeGreaterThan(9 * MINUTE);

    await restart(source);
    await idle();
    const second = await queue.getJobSchedulers();
    expect(second).toHaveLength(1);
    expect(second[0]!.next).toBe(first[0]!.next);
    expect(await queue.getDelayedCount()).toBe(1);
  });
});

describe('sin clave de Finnhub, y luego con clave', () => {
  it('sin clave: ninguna petición; las categorías y las solicitudes terminan unavailable con el mensaje de la clave', async () => {
    await startPipeline(null);
    await apiRequest('AAPL');
    await publish(request('AAPL'));

    await waitFor(
      'AAPL unavailable',
      async () => (await statusOf('AAPL'))?.status === 'unavailable' || undefined,
    );

    expect((await statusOf('AAPL'))?.message).toBe(MSG_NO_KEY);
    for (const category of NEWS_FEED_CATEGORIES) {
      expect(await feedOf(category)).toMatchObject({ status: 'unavailable', message: MSG_NO_KEY });
    }
    expect(await count('news_articles')).toBe(0);
  });

  it('al arrancar CON clave, lo que quedó unavailable por la clave (y solo eso) vuelve a pendiente', async () => {
    await startPipeline(null);
    await apiRequest('AAPL');
    await apiRequest('MSFT');
    await waitFor('AAPL y MSFT unavailable', async () =>
      (await statusOf('AAPL'))?.status === 'unavailable' &&
      (await statusOf('MSFT'))?.status === 'unavailable'
        ? true
        : undefined,
    );
    // MSFT, además, tuvo antes un motivo distinto (el plan): no debe volver a pendiente.
    await prisma.$executeRawUnsafe(
      `UPDATE news_status SET message = $2 WHERE instrument_id = $1`,
      await idOf('MSFT'),
      MSG_NO_PLAN,
    );
    await prisma.$executeRawUnsafe(
      `UPDATE news_feeds SET message = $1 WHERE category = 'merger'`,
      MSG_NO_PLAN,
    );

    const stub = createNewsStub({ now: () => clock.current.getTime() });
    const { logger } = await restart(stub.client);
    await waitFor('categorías generales', async () => {
      const ready = await feedsReady();
      return ready || (await feedOf('general'))?.status === 'ready' ? true : undefined;
    });

    // AAPL vuelve a pendiente (la API lo volverá a pedir al abrir la ficha); MSFT sigue por el plan.
    expect(await statusOf('AAPL')).toMatchObject({ status: 'pending', message: null });
    expect(await statusOf('MSFT')).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
    expect((await feedOf('general'))?.message).toBeNull();
    expect(logger.text('log')).toContain('Hay clave de Finnhub: vuelven a pendientes');

    // Y la siguiente solicitud ya se atiende de verdad.
    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await waitFor('AAPL ready', isReady('AAPL'));
    expect(await count('news_articles', `category = 'company'`)).toBeGreaterThan(3);
  });
});

describe('apagado limpio', () => {
  it('cierra la suscripción al canal con sufijo y el worker, y no deja jobs a medias', async () => {
    const source = new FakeNewsSource().setCompany('AAPL', articles(1, 2));
    const running = await startPipeline(source);
    expect(await redis.pubsub('CHANNELS', 'news-request:db1')).toEqual(['news-request:db1']);

    await running.stop();
    pipeline = undefined;

    expect(await redis.pubsub('CHANNELS', 'news-request:db1')).toEqual([]);
    // Ya nadie escucha: un aviso nuevo no se pierde, queda en la BD para el próximo arranque.
    await apiRequest('AAPL');
    await publish(request('AAPL'));
    await sleepMs(600);
    expect(source.companyCallsOf('AAPL')).toBe(0);
    expect((await statusOf('AAPL'))?.requested_at).not.toBeNull();

    await startPipeline(source);
    await waitFor('AAPL ready', isReady('AAPL'));
  });
});

describe('registros', () => {
  it('ningún log de estas pruebas lleva la clave de Finnhub ni direcciones con datos', () => {
    expect(everLogged.length).toBeGreaterThan(10);
    const everything = everLogged.join('\n');
    expect(everything).not.toContain(NEWS_TEST_API_KEY);
    expect(everything).not.toMatch(/token=/i);
    expect(everything).not.toMatch(/https?:\/\//i);
  });
});
