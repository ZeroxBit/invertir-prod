import { FundamentalsError } from '@invertir/fundamentals';
import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { EarningsCalendarRunner } from '../../src/earnings-calendar/earnings-calendar-sync';
import { EarningsCalendarStartup } from '../../src/earnings-calendar/earnings-calendar-startup';
import { PrismaEarningsCalendarStore } from '../../src/earnings-calendar/earnings-calendar.store';
import { EarningsCalendarProcessor } from '../../src/earnings-calendar/earnings-calendar.processor';
import {
  MSG_AUTH,
  MSG_GENERIC,
  MSG_NO_KEY,
  MSG_NO_PLAN,
} from '../../src/earnings-calendar/messages';
import {
  BullEarningsCalendarQueue,
  EARNINGS_CALENDAR_EVERY_MS,
  EARNINGS_CALENDAR_JOB_OPTIONS,
  EARNINGS_CALENDAR_SCHEDULER_ID,
} from '../../src/earnings-calendar/queue-port';
import type { EarningsCalendarSource } from '../../src/earnings-calendar/sources';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { parseRedisUrl } from '../../src/redis/redis-options';
import {
  CALENDAR_NOW,
  CALENDAR_TEST_API_KEY,
  createCalendarStub,
  event,
  FakeCalendarSource,
  rawRow,
  rawRowsOnDay,
} from '../helpers/earnings-calendar';
import { recordingLogger, type RecordingLogger } from '../helpers/fakes';
import { TEST_REDIS_URL } from './constants';
import { createPrisma, createRedis, resetDatabase, resetRedis, waitFor } from './helpers';

/**
 * El calendario de resultados de extremo a extremo: BD `invertir_test_worker`, Redis índice 1, BullMQ
 * real, el procesador de producción y, según el caso, el cliente REAL de Finnhub alimentado por un
 * mundo de filas crudas (con su tope de 1,500) o una fuente programable. Nunca la red.
 *
 * Cada test arranca su propio "worker" (cola y procesador) y lo apaga al terminar; un "reinicio" es
 * apagarlo y arrancar otro sobre la misma BD y la misma cola. El reloj es propio y fijo: la ventana
 * va del 18 nov 2026 al 10 mar 2027. El calendario no usa canales de pub/sub (la descarga es
 * periódica, nadie la pide), así que no hay nada que publicar ni escuchar sin sufijo.
 */
const QUEUE = 'earnings-calendar-integration-test';
const connection = parseRedisUrl(TEST_REDIS_URL);
const MINUTE = 60_000;

const clock = { current: CALENDAR_NOW };
const now = () => clock.current;
const noSleep = async () => undefined;

let prisma: PrismaService;
let redis: Redis;
let queue: Queue;
let store: PrismaEarningsCalendarStore;
let port: BullEarningsCalendarQueue;
let pipeline: Pipeline | undefined;
let loggers: RecordingLogger[] = [];
/** Todo lo que se registró en todas las pruebas de este archivo (para la comprobación final). */
const everLogged: string[] = [];

interface Pipeline {
  logger: RecordingLogger;
  stop(): Promise<void>;
}

/**
 * Arranca lo que arranca el worker con el calendario: el arranque (`EarningsCalendarStartup`) y el
 * procesador de la cola (el MISMO `EarningsCalendarProcessor` de producción). `source = null` es un
 * worker sin `FINNHUB_API_KEY`.
 */
async function startPipeline(source: EarningsCalendarSource | null): Promise<Pipeline> {
  const logger = recordingLogger();
  loggers.push(logger);
  const processor = new EarningsCalendarProcessor(
    new EarningsCalendarRunner({ store, source, logger, now, sleep: noSleep }),
  );
  const worker = new Worker(QUEUE, (job: Job) => processor.process(job), {
    connection,
    concurrency: 1,
  });
  // Cerrar un worker de BullMQ antes de que termine de conectar deja promesas rechazadas sin
  // atender ("Connection is closed"): los tests que reinician enseguida esperan a que esté listo.
  await worker.waitUntilReady();
  await new EarningsCalendarStartup({
    store,
    queue: port,
    hasKey: source !== null,
    logger,
    now,
  }).run();
  const started: Pipeline = {
    logger,
    async stop() {
      await worker.close();
    },
  };
  pipeline = started;
  return started;
}

/** Una "reiniciada": apaga el worker actual y arranca otro con la misma BD y la misma cola. */
async function restart(source: EarningsCalendarSource | null): Promise<Pipeline> {
  await pipeline?.stop();
  pipeline = undefined;
  return startPipeline(source);
}

async function rows<T>(sql: string, ...params: unknown[]): Promise<T[]> {
  return prisma.$queryRawUnsafe<T[]>(sql, ...params);
}

const count = async (where = 'true'): Promise<number> =>
  (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM earnings_calendar WHERE ${where}`))[0]!
    .n;

/** `símbolo@día` de las filas guardadas, ordenadas. */
const stored = async (where = 'true'): Promise<string[]> =>
  (
    await rows<{ symbol: string; day: string }>(
      `SELECT symbol, report_date::text AS day FROM earnings_calendar WHERE ${where}
       ORDER BY report_date, symbol`,
    )
  ).map((row) => `${row.symbol}@${row.day}`);

const syncRow = async () =>
  (
    await rows<{
      status: string;
      message: string | null;
      fetched_at: Date | null;
      covered_from: string | null;
      covered_to: string | null;
    }>(
      `SELECT status::text, message, fetched_at, covered_from::text, covered_to::text
       FROM earnings_calendar_sync WHERE id = 1`,
    )
  )[0];

/** Espera a que una pasada termine bien con `fetched_at` = `at`. */
const passDone = (at: Date) => async () => {
  const row = await syncRow();
  return (row?.status === 'ready' && row.fetched_at?.getTime() === at.getTime()) || undefined;
};

const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Espera a que no queden jobs esperando ni en curso (los de reintento y el periódico siguen "delayed"). */
async function idle(): Promise<void> {
  await waitFor('cola del calendario sin jobs esperando ni en curso', async () => {
    const counts = await queue.getJobCounts('wait', 'active', 'prioritized');
    return Object.values(counts).every((n) => n === 0) || undefined;
  });
}

beforeAll(async () => {
  prisma = createPrisma();
  redis = createRedis();
  await resetDatabase(prisma);
  await resetRedis(redis);
  store = new PrismaEarningsCalendarStore(prisma);
  queue = new Queue(QUEUE, { connection });
  // Espera corta entre reintentos, para no esperar los 30 s de producción (los valores reales se
  // comprueban en earnings-calendar-queue.integration.test.ts).
  port = new BullEarningsCalendarQueue(queue, {
    ...EARNINGS_CALENDAR_JOB_OPTIONS,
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
  clock.current = CALENDAR_NOW;
  loggers = [];
  await queue.obliterate({ force: true });
  await resetDatabase(prisma);
});

afterEach(async () => {
  await pipeline?.stop();
  pipeline = undefined;
  everLogged.push(...loggers.flatMap((logger) => logger.messages.map((item) => item.message)));
});

describe('descarga del calendario con el cliente REAL de Finnhub', () => {
  it('al arrancar descarga la ventana entera y deja ready con fetched_at y el rango cubierto', async () => {
    const stub = createCalendarStub({
      now: () => clock.current.getTime(),
      world: [
        rawRow('AAPL', '2026-11-20', { hour: 'amc' }),
        rawRow('MSFT', '2026-12-09', { hour: '', epsActual: 2.1, revenueActual: 6.1e10 }),
        rawRow('NVDA', '2027-03-10', { hour: 'bmo' }),
        rawRow('OUTSIDE', '2027-03-11'), // fuera de la ventana: Finnhub no lo da en ningún trozo
      ],
    });

    const { logger } = await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    expect(await stored()).toEqual(['AAPL@2026-11-20', 'MSFT@2026-12-09', 'NVDA@2027-03-10']);
    expect(await syncRow()).toMatchObject({
      status: 'ready',
      message: null,
      covered_from: '2026-11-18',
      covered_to: '2027-03-10',
    });
    expect(stub.calls).toHaveLength(9);
    expect(stub.calls[0]).toEqual({ from: '2026-11-18', to: '2026-12-01' });
    expect(stub.calls[8]).toEqual({ from: '2027-03-10', to: '2027-03-10' });
    // El MISMO código del cliente limpió las filas: hora vacía a nulo, reales conservados.
    const [msft] = await rows<{ hour: string | null; eps_actual: number | null }>(
      `SELECT hour::text AS hour, eps_actual FROM earnings_calendar WHERE symbol = 'MSFT'`,
    );
    expect(msft).toEqual({ hour: null, eps_actual: 2.1 });
    expect(logger.text('log')).toBe(
      'Calendario de resultados: 3 presentaciones del 18 nov al 10 mar (9 peticiones)',
    );
    expect([...stub.tokens]).toEqual([CALENDAR_TEST_API_KEY]);
  });

  it('partición adaptativa: un trozo truncado se parte y otro de un día que sigue truncado se acepta', async () => {
    const stub = createCalendarStub({
      now: () => clock.current.getTime(),
      world: [
        // 1,700 filas en el trozo del 2 al 15 de diciembre: Finnhub da las 1,500 de fecha más lejana.
        ...rawRowsOnDay('2026-12-03', 700, 'A'),
        ...rawRowsOnDay('2026-12-10', 700, 'B'),
        ...rawRowsOnDay('2026-12-14', 300, 'C'),
        // 1,600 en un solo día: ni un trozo de un día cabe.
        ...rawRowsOnDay('2027-01-05', 1600, 'D'),
      ],
    });

    const { logger } = await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    // Trozo del 2 al 15 de diciembre: se partió y se recuperaron las 1,700 filas.
    expect(await count(`report_date BETWEEN '2026-12-02' AND '2026-12-15'`)).toBe(1700);
    expect(await count(`report_date = '2026-12-03'`)).toBe(700);
    expect(stub.callsOf('2026-12-02', '2026-12-08')).toBe(1);
    expect(stub.callsOf('2026-12-09', '2026-12-15')).toBe(1);
    // El día de 1,600: se partió hasta 1 día y se aceptan las 1,500 que da Finnhub.
    expect(stub.callsOf('2027-01-05', '2027-01-05')).toBe(1);
    expect(await count(`report_date = '2027-01-05'`)).toBe(1500);
    expect(stub.calls).toHaveLength(17);
    expect(logger.text('warn')).toContain('el 5 ene sigue truncado con un solo día');
    expect(logger.text('log')).toBe(
      'Calendario de resultados: 3,200 presentaciones del 18 nov al 10 mar ' +
        '(17 peticiones, 4 trozos partidos, 1 día truncado)',
    );
    expect((await syncRow())?.status).toBe('ready');
  });

  it('una empresa que cambia de fecha entre dos pasadas no deja la fila vieja; las demás no se tocan', async () => {
    const stub = createCalendarStub({
      now: () => clock.current.getTime(),
      world: [
        rawRow('AAPL', '2026-12-12'),
        rawRow('MSFT', '2026-12-05'),
        rawRow('NVDA', '2027-02-01'),
      ],
    });
    await startPipeline(stub.client);
    await waitFor('primera pasada', passDone(CALENDAR_NOW));
    expect(await stored()).toEqual(['MSFT@2026-12-05', 'AAPL@2026-12-12', 'NVDA@2027-02-01']);

    // Una hora después AAPL y NVDA cambian de fecha dentro de su trozo; MSFT sigue igual.
    stub.setWorld([
      rawRow('AAPL', '2026-12-14'),
      rawRow('MSFT', '2026-12-05'),
      rawRow('NVDA', '2027-02-05'),
    ]);
    clock.current = new Date(CALENDAR_NOW.getTime() + 60 * MINUTE);
    await restart(stub.client);
    await waitFor('segunda pasada', passDone(clock.current));

    expect(await stored()).toEqual(['MSFT@2026-12-05', 'AAPL@2026-12-14', 'NVDA@2027-02-05']);
  });

  it('las filas anteriores a la ventana y dentro de la retención no se tocan', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO earnings_calendar (symbol, report_date) VALUES ('OLD', '2026-10-20')`,
    );
    const stub = createCalendarStub({
      now: () => clock.current.getTime(),
      world: [rawRow('AAPL', '2026-12-09')],
    });

    await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    expect(await stored()).toEqual(['OLD@2026-10-20', 'AAPL@2026-12-09']);
  });

  it('un reinicio no repite las peticiones: ni el calendario al día, ni el job periódico', async () => {
    const stub = createCalendarStub({
      now: () => clock.current.getTime(),
      world: [rawRow('AAPL', '2026-12-09')],
    });
    await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));
    await idle();
    const requests = stub.calls.length;
    const firstScheduler = (await queue.getJobSchedulers())[0];

    clock.current = new Date(CALENDAR_NOW.getTime() + MINUTE);
    const { logger } = await restart(stub.client); // el arranque encola otra pasada: debe descartarse sola
    await idle();
    await sleepMs(400);

    expect(stub.calls.length).toBe(requests);
    expect((await syncRow())?.fetched_at).toEqual(CALENDAR_NOW);
    expect(logger.messages).toHaveLength(0); // sin ruido
    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]!.next).toBe(firstScheduler!.next);
    expect(await queue.getDelayedCount()).toBe(1);
  });

  it('pasados 55 minutos, una pasada nueva vuelve a pedir la ventana entera', async () => {
    const stub = createCalendarStub({
      now: () => clock.current.getTime(),
      world: [rawRow('AAPL', '2026-12-09')],
    });
    await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));
    await idle();

    clock.current = new Date(CALENDAR_NOW.getTime() + 56 * MINUTE);
    await restart(stub.client);
    await waitFor('segunda pasada', passDone(clock.current));

    expect(stub.calls).toHaveLength(18);
  });

  it('registra el job periódico UNA vez, cada 60 minutos, con la primera ejecución diferida', async () => {
    const stub = createCalendarStub({ now: () => clock.current.getTime() });
    await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));
    await idle();

    const schedulers = await queue.getJobSchedulers();
    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({
      key: EARNINGS_CALENDAR_SCHEDULER_ID,
      name: 'earnings-calendar-sync',
      every: EARNINGS_CALENDAR_EVERY_MS,
    });
    expect(EARNINGS_CALENDAR_EVERY_MS).toBe(60 * MINUTE);
    const delayed = await queue.getDelayed();
    expect(delayed).toHaveLength(1);
    expect(delayed[0]!.opts.delay).toBeGreaterThan(59 * MINUTE);
  });
});

describe('trozos vacíos', () => {
  it('un trozo vacío pasajero con filas guardadas: se pregunta otra vez y se sustituye', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO earnings_calendar (symbol, report_date) VALUES ('GONE', '2026-12-04')`,
    );
    const stub = createCalendarStub({
      now: () => clock.current.getTime(),
      world: [rawRow('AAPL', '2026-12-09')],
    });
    // El trozo del 2 al 15 de diciembre viene vacío SOLO la primera vez (200 con una lista vacía).
    let asked = 0;
    stub.setOverride((range) => {
      if (range.from !== '2026-12-02') return undefined;
      asked++;
      return asked === 1
        ? new Response(JSON.stringify({ earningsCalendar: [] }), { status: 200 })
        : undefined;
    });

    await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    expect(stub.callsOf('2026-12-02', '2026-12-15')).toBe(2);
    expect(await stored()).toEqual(['AAPL@2026-12-09']); // GONE se sustituyó
  });

  it('un trozo vacío persistente con filas guardadas: NO borra nada y lo anota en el log', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO earnings_calendar (symbol, report_date) VALUES ('KEEP', '2026-12-04')`,
    );
    const stub = createCalendarStub({ now: () => clock.current.getTime(), world: [] });

    const { logger } = await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    expect(await stored()).toEqual(['KEEP@2026-12-04']);
    expect(stub.callsOf('2026-12-02', '2026-12-15')).toBe(2);
    expect(logger.text('warn')).toContain(
      'del 2 dic al 15 dic viene vacío y la BD tiene filas ahí',
    );
    expect(logger.text('log')).toContain('1 trozo vacío sin tocar');
    expect((await syncRow())?.status).toBe('ready');
  });

  it('un calendario vacío sin filas guardadas no pregunta dos veces', async () => {
    const stub = createCalendarStub({ now: () => clock.current.getTime(), world: [] });

    await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    expect(stub.calls).toHaveLength(9);
  });
});

describe('retención', () => {
  it('al final de cada pasada borra lo anterior a hoy − 90 días', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO earnings_calendar (symbol, report_date) VALUES
         ('OLD1', '2026-06-01'), ('OLD2', '2026-09-09'), ('EDGE', '2026-09-10')`,
    );
    const stub = createCalendarStub({
      now: () => clock.current.getTime(),
      world: [rawRow('AAPL', '2026-12-09')],
    });

    const { logger } = await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    expect(await stored()).toEqual(['EDGE@2026-09-10', 'AAPL@2026-12-09']);
    expect(logger.text('log')).toContain('2 antiguas borradas');
  });

  it('covered_from no baja del límite de retención aunque el estado anterior fuera más antiguo', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO earnings_calendar_sync (id, status, fetched_at, covered_from, covered_to)
       VALUES (1, 'ready', $1, '2026-06-01', '2027-03-01')`,
      new Date(CALENDAR_NOW.getTime() - 3 * 60 * MINUTE),
    );
    const stub = createCalendarStub({ now: () => clock.current.getTime() });

    await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    expect(await syncRow()).toMatchObject({ covered_from: '2026-09-10', covered_to: '2027-03-10' });
  });
});

describe('fallos', () => {
  it('un trozo que falla con un error transitorio: el job se reintenta y termina ready', async () => {
    const source = new FakeCalendarSource([
      event('AAPL', '2026-11-20'),
      event('MSFT', '2027-03-10'),
    ]);
    let failed = false;
    source.handler = (range) => {
      if (range.from === '2026-12-30' && !failed) {
        failed = true;
        return new FundamentalsError('network', 'sin red');
      }
      return undefined;
    };
    const { logger } = await startPipeline(source);

    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    // Intento 1: 4 peticiones (la cuarta falla); intento 2: la pasada entera, 9.
    expect(source.calls).toHaveLength(13);
    expect(await stored()).toEqual(['AAPL@2026-11-20', 'MSFT@2027-03-10']);
    expect(logger.text('warn')).toContain('intento 1 de 3, se reintentará');
  });

  it('un trozo que siempre falla: tras 3 intentos queda en error con mensaje de usuario y conserva lo guardado', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO earnings_calendar_sync (id, status, fetched_at, covered_from, covered_to)
       VALUES (1, 'ready', $1, '2026-11-10', '2027-03-09')`,
      new Date(CALENDAR_NOW.getTime() - 2 * 60 * MINUTE),
    );
    const source = new FakeCalendarSource([event('AAPL', '2026-11-20')]);
    source.handler = (range) =>
      range.from === '2026-12-16' ? new FundamentalsError('network', 'sin red') : undefined;
    await startPipeline(source);

    await waitFor(
      'calendario en error',
      async () => (await syncRow())?.status === 'error' || undefined,
    );

    expect(await syncRow()).toMatchObject({
      status: 'error',
      message: MSG_GENERIC,
      covered_from: '2026-11-10',
      covered_to: '2027-03-09',
    });
    expect((await syncRow())?.fetched_at).toEqual(
      new Date(CALENDAR_NOW.getTime() - 2 * 60 * MINUTE),
    );
    // El trozo anterior al que falla sí se guardó.
    expect(await stored()).toEqual(['AAPL@2026-11-20']);
    expect(source.callsOf('2026-12-16', '2026-12-29')).toBe(3);
    // El job terminó: la cola queda libre para la siguiente pasada.
    await idle();
    expect(await queue.getJob('earnings-calendar-pass')).toBeUndefined();
  });

  it('plan (403): unavailable al primer intento, sin reintentos y con el mensaje del plan', async () => {
    const stub = createCalendarStub({ now: () => clock.current.getTime(), failStatus: 403 });
    const { logger } = await startPipeline(stub.client);

    await waitFor('calendario unavailable', async () =>
      (await syncRow())?.status === 'unavailable' ? true : undefined,
    );
    await idle();

    expect((await syncRow())?.message).toBe(MSG_NO_PLAN);
    expect(MSG_NO_PLAN).toBe('Finnhub no da el calendario de resultados con este plan.');
    expect(stub.calls).toHaveLength(1);
    expect(JSON.stringify(logger.messages)).not.toContain(CALENDAR_TEST_API_KEY);
  });

  it('auth (401): error que dice que la clave no es válida', async () => {
    const stub = createCalendarStub({ now: () => clock.current.getTime(), failStatus: 401 });
    await startPipeline(stub.client);

    await waitFor(
      'calendario en error',
      async () => (await syncRow())?.status === 'error' || undefined,
    );

    expect((await syncRow())?.message).toBe(MSG_AUTH);
    expect(stub.calls).toHaveLength(1);
  });

  it('un unavailable por el plan reciente no se repite en un reinicio', async () => {
    const stub = createCalendarStub({ now: () => clock.current.getTime(), failStatus: 403 });
    await startPipeline(stub.client);
    await waitFor('calendario unavailable', async () =>
      (await syncRow())?.status === 'unavailable' ? true : undefined,
    );
    await idle();

    clock.current = new Date(CALENDAR_NOW.getTime() + 5 * MINUTE);
    await restart(stub.client);
    await idle();
    await sleepMs(400);

    expect(stub.calls).toHaveLength(1);
  });
});

describe('sin clave de Finnhub, y luego con clave', () => {
  it('sin clave: ninguna petición y el calendario queda unavailable con el mensaje de la clave', async () => {
    const { logger } = await startPipeline(null);

    await waitFor('calendario unavailable', async () =>
      (await syncRow())?.status === 'unavailable' ? true : undefined,
    );

    expect(await syncRow()).toMatchObject({ message: MSG_NO_KEY });
    expect(await count()).toBe(0);
    expect(logger.text('warn')).toContain('FINNHUB_API_KEY no está definida');
    // Sin clave no se registra el job periódico.
    expect(await queue.getJobSchedulers()).toEqual([]);
  });

  it('al arrancar CON clave, lo que quedó unavailable por la clave vuelve a pendiente y se descarga', async () => {
    await startPipeline(null);
    await waitFor('calendario unavailable', async () =>
      (await syncRow())?.status === 'unavailable' ? true : undefined,
    );
    const stub = createCalendarStub({
      now: () => clock.current.getTime(),
      world: [rawRow('AAPL', '2026-12-09')],
    });

    const { logger } = await restart(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));

    expect(await syncRow()).toMatchObject({ status: 'ready', message: null });
    expect(await stored()).toEqual(['AAPL@2026-12-09']);
    expect(logger.text('log')).toContain('Hay clave de Finnhub');
    expect(await queue.getJobSchedulers()).toHaveLength(1);
  });

  it('un unavailable por otro motivo (el plan) no se toca al arrancar con clave', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO earnings_calendar_sync (id, status, message, updated_at)
       VALUES (1, 'unavailable', $1, $2)`,
      MSG_NO_PLAN,
      new Date(CALENDAR_NOW.getTime() - MINUTE),
    );
    const stub = createCalendarStub({ now: () => clock.current.getTime() });

    await startPipeline(stub.client);
    await idle();
    await sleepMs(300);

    expect(await syncRow()).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
    expect(stub.calls).toHaveLength(0);
  });
});

describe('estado durante la descarga', () => {
  it('pasa por loading si no estaba ready y no parpadea si lo estaba', async () => {
    const seen = new Set<string>();
    const source = new FakeCalendarSource([event('AAPL', '2026-12-09')]);
    source.handler = async () => {
      seen.add((await syncRow())?.status ?? 'none');
      return undefined;
    };

    await startPipeline(source);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));
    expect([...seen]).toEqual(['loading']);

    seen.clear();
    clock.current = new Date(CALENDAR_NOW.getTime() + 60 * MINUTE);
    await restart(source);
    await waitFor('segunda pasada', passDone(clock.current));
    expect([...seen]).toEqual(['ready']);
  });
});

describe('apagado limpio', () => {
  it('cierra el worker sin dejar jobs a medias y no abre ninguna suscripción a canales', async () => {
    const stub = createCalendarStub({ now: () => clock.current.getTime() });
    const running = await startPipeline(stub.client);
    await waitFor('calendario listo', passDone(CALENDAR_NOW));
    await idle();

    // El calendario se descarga solo: no escucha ni publica en ningún canal de pub/sub.
    expect(await redis.pubsub('CHANNELS', '*calendar*')).toEqual([]);
    expect(await redis.pubsub('CHANNELS', '*earnings*')).toEqual([]);

    await running.stop();
    pipeline = undefined;

    expect(await queue.getActiveCount()).toBe(0);
    // La pasada programada sigue en la cola para el siguiente arranque.
    expect(await queue.getDelayedCount()).toBe(1);
  });
});

describe('registros', () => {
  it('ningún log de estas pruebas lleva la clave de Finnhub ni direcciones con datos', () => {
    expect(everLogged.length).toBeGreaterThan(8);
    const everything = everLogged.join('\n');
    expect(everything).not.toContain(CALENDAR_TEST_API_KEY);
    expect(everything).not.toMatch(/token=/i);
    expect(everything).not.toMatch(/https?:\/\//i);
  });
});
