import { MockMarketDataProvider } from '@invertir/market-data';
import type { NotificationItem, Quote } from '@invertir/shared';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AlertEvaluator } from '../../src/alerts/alert-evaluator';
import { EvaluatingQuoteSink } from '../../src/alerts/evaluating-quote-sink';
import {
  RedisNotificationPublisher,
  type NotificationPublisher,
} from '../../src/alerts/notification-publisher';
import { PrismaAlertEvaluationStore } from '../../src/db/alert-evaluation.store';
import { PrismaCandleStore } from '../../src/db/candle.store';
import { PrismaInstrumentStore } from '../../src/db/instrument.store';
import type { AlertEvaluationStore } from '../../src/db/ports';
import { PrismaQuoteStore } from '../../src/db/quote.store';
import { RedisDailySyncMarker } from '../../src/jobs/daily-sync-marker';
import { RedisHistoryRetryGuard } from '../../src/jobs/history-retry-guard';
import { DailySyncHandler } from '../../src/jobs/handlers/daily-sync.handler';
import { QuotesPollHandler } from '../../src/jobs/handlers/quotes-poll.handler';
import { RedisQuoteSink } from '../../src/jobs/quote-sink';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { recordingLogger } from '../helpers/fakes';
import { TEST_CHANNELS } from './constants';
import { createPrisma, createRedis, resetDatabase, resetRedis, waitFor } from './helpers';

/**
 * El evaluador de alertas con la BD `invertir_test_worker` y el Redis índice 1 reales: el disparo
 * único (cotizaciones repetidas, evaluaciones simultáneas, reinicios), la alerta en espera, las
 * ediciones a mitad de la evaluación, el fallo de Redis y la transacción del aviso.
 *
 * El pub/sub de Redis es del servidor entero: los avisos que lleguen al suscriptor se filtran por el
 * instante de cotización de estas pruebas (2031), para no contar los de otras pruebas del monorepo.
 */
const T1 = new Date('2031-03-03T16:00:00.000Z');
const minutes = (count: number) => new Date(T1.getTime() + count * 60_000);
/** `last_evaluated_at` de una alerta ya observada al crearla: anterior a cualquier cotización del test, también la de cierre de Londres. */
const OBSERVED_BEFORE = new Date('2031-01-01T00:00:00.000Z');
const NOW = new Date('2031-03-03T16:05:00.000Z');

let prisma: PrismaService;
let redis: Redis;
let subscriber: Redis;
let store: PrismaAlertEvaluationStore;
let logger: ReturnType<typeof recordingLogger>;
const received: NotificationItem[] = [];

function quote(symbol: string, price: number, at: Date, changePercent = 0): Quote {
  return {
    symbol,
    price,
    change: 0,
    changePercent,
    volume: 1000,
    previousClose: price,
    dayHigh: price,
    dayLow: price,
    updatedAt: at.toISOString(),
  };
}

const idOf = async (symbol: string): Promise<number> =>
  (await prisma.instrument.findUniqueOrThrow({ where: { symbol }, select: { id: true } })).id;

async function createAlert(
  symbol: string,
  data: {
    kind?: 'price' | 'change_percent' | 'rsi' | 'sma';
    direction?: 'above' | 'below';
    threshold?: string | null;
    period?: number | null;
    armed?: boolean;
    armedAfterSession?: Date | null;
    /** Por defecto ya observada (como la deja la API si al crearla había cotización); `null`: nunca. */
    lastEvaluatedAt?: Date | null;
  } = {},
) {
  const kind = data.kind ?? 'price';
  return prisma.alert.create({
    data: {
      instrumentId: await idOf(symbol),
      kind,
      direction: data.direction ?? 'above',
      threshold: data.threshold === undefined ? (kind === 'sma' ? null : '200') : data.threshold,
      period: data.period ?? null,
      armed: data.armed ?? true,
      armedAfterSession: data.armedAfterSession ?? null,
      lastEvaluatedAt: data.lastEvaluatedAt === undefined ? OBSERVED_BEFORE : data.lastEvaluatedAt,
    },
  });
}

const alertRow = (id: number) => prisma.alert.findUniqueOrThrow({ where: { id } });
const notificationCount = () => prisma.notification.count();

function evaluatorWith(
  overrides: {
    store?: AlertEvaluationStore;
    publisher?: NotificationPublisher;
    simulated?: boolean;
  } = {},
): AlertEvaluator {
  return new AlertEvaluator({
    store: overrides.store ?? store,
    publisher:
      overrides.publisher ?? new RedisNotificationPublisher(redis, TEST_CHANNELS.notifications),
    isSimulated: async () => overrides.simulated ?? true,
    now: () => NOW,
    logger,
  });
}

async function ids(...symbols: string[]): Promise<Map<string, number>> {
  return new Map(await Promise.all(symbols.map(async (s) => [s, await idOf(s)] as const)));
}

/** Avisos publicados en Redis con esta alerta, tras dejar que lleguen. */
async function published(alertId: number): Promise<NotificationItem[]> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  return received.filter((item) => item.alertId === alertId);
}

beforeAll(async () => {
  prisma = createPrisma();
  redis = createRedis();
  await resetDatabase(prisma);
  await resetRedis(redis);

  const provider = new MockMarketDataProvider({ now: () => T1 });
  await new PrismaInstrumentStore(prisma).upsertCatalog(
    await provider.listInstruments(),
    new Set(),
  );

  subscriber = createRedis();
  subscriber.on('message', (_channel: string, message: string) => {
    const item = JSON.parse(message) as NotificationItem;
    if (item.data?.quotedAt?.startsWith('2031-')) received.push(item);
  });
  await subscriber.subscribe(TEST_CHANNELS.notifications);
});

afterAll(async () => {
  await subscriber.quit();
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

beforeEach(async () => {
  logger = recordingLogger();
  store = new PrismaAlertEvaluationStore(prisma, logger);
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE notifications, alerts, candles_1d RESTART IDENTITY CASCADE',
  );
  received.length = 0;
});

afterEach(async () => {
  // Por si una prueba dejó la restricción que hace fallar los avisos.
  await prisma.$executeRawUnsafe(
    'ALTER TABLE notifications DROP CONSTRAINT IF EXISTS zz_test_fail',
  );
});

describe('disparo único (BD y Redis reales)', () => {
  it('al cruzar: la alerta pasa a triggered, se guarda el aviso en la misma transacción y se publica', async () => {
    const alert = await createAlert('AAPL');
    const evaluator = evaluatorWith();

    const report = await evaluator.evaluate([quote('AAPL', 201.5, T1, 1.2)], await ids('AAPL'));

    expect(report).toMatchObject({ evaluated: 1, triggered: 1, failed: 0 });
    const row = await alertRow(alert.id);
    expect(row).toMatchObject({
      status: 'triggered',
      armed: true,
      lastValue: 201.5,
      triggeredValue: 201.5,
    });
    expect(row.triggeredAt).toEqual(NOW);
    expect(row.lastEvaluatedAt).toEqual(T1);

    const notifications = await prisma.notification.findMany();
    expect(notifications).toHaveLength(1);
    const [stored] = notifications;
    expect(stored).toMatchObject({
      alertId: alert.id,
      instrumentId: await idOf('AAPL'),
      simulated: true,
      readAt: null,
    });
    expect(stored?.createdAt).toEqual(NOW);
    expect(stored?.data).toEqual({
      condition: { kind: 'price', direction: 'above', threshold: '200' },
      symbol: 'AAPL',
      name: expect.any(String),
      currency: 'USD',
      value: 201.5,
      reference: 200,
      price: 201.5,
      quotedAt: T1.toISOString(),
    });

    const messages = await waitFor('aviso publicado', async () => {
      const items = await published(alert.id);
      return items.length > 0 ? items : undefined;
    });
    expect(messages).toEqual([
      {
        id: stored?.id,
        alertId: alert.id,
        data: stored?.data,
        simulated: true,
        createdAt: NOW.toISOString(),
        readAt: null,
      },
    ]);
  });

  it('con cotizaciones repetidas y posteriores dispara una sola vez', async () => {
    const alert = await createAlert('AAPL');
    const evaluator = evaluatorWith();
    const map = await ids('AAPL');

    await evaluator.evaluate([quote('AAPL', 201, T1)], map);
    await evaluator.evaluate([quote('AAPL', 201, T1)], map);
    await evaluator.evaluate([quote('AAPL', 230, minutes(1))], map);
    await evaluator.evaluate([quote('AAPL', 250, minutes(2))], map);

    expect(await notificationCount()).toBe(1);
    expect(await published(alert.id)).toHaveLength(1);
    expect((await alertRow(alert.id)).triggeredValue).toBe(201);
  });

  it('con evaluaciones simultáneas (varios evaluadores a la vez) dispara una sola vez', async () => {
    const alert = await createAlert('AAPL');
    const map = await ids('AAPL');

    const reports = await Promise.all(
      Array.from({ length: 6 }, () => evaluatorWith().evaluate([quote('AAPL', 201, T1)], map)),
    );

    expect(reports.reduce((total, report) => total + report.triggered, 0)).toBe(1);
    expect(await notificationCount()).toBe(1);
    expect(await published(alert.id)).toHaveLength(1);
  });

  it('con evaluaciones simultáneas de cotizaciones DISTINTAS tampoco dispara dos veces', async () => {
    await createAlert('AAPL');
    const map = await ids('AAPL');

    await Promise.all([
      evaluatorWith().evaluate([quote('AAPL', 201, T1)], map),
      evaluatorWith().evaluate([quote('AAPL', 202, minutes(1))], map),
      evaluatorWith().evaluate([quote('AAPL', 203, minutes(2))], map),
    ]);

    expect(await notificationCount()).toBe(1);
  });

  it('tras reiniciar el worker (otro cliente de BD y otro evaluador) no vuelve a disparar', async () => {
    const alert = await createAlert('AAPL');
    const map = await ids('AAPL');
    await evaluatorWith().evaluate([quote('AAPL', 201, T1)], map);

    // «Reinicio»: una conexión nueva a la BD y estado nuevo en memoria.
    const restarted = createPrisma();
    try {
      const evaluator = evaluatorWith({ store: new PrismaAlertEvaluationStore(restarted, logger) });
      await evaluator.evaluate([quote('AAPL', 201, T1)], map);
      await evaluator.evaluate([quote('AAPL', 260, minutes(10))], map);
    } finally {
      await restarted.$disconnect();
    }

    expect(await notificationCount()).toBe(1);
    expect(await published(alert.id)).toHaveLength(1);
  });

  it('reactivada por el usuario (otra vez active, armada y sin evaluar), puede volver a dispararse', async () => {
    const alert = await createAlert('AAPL');
    const evaluator = evaluatorWith();
    const map = await ids('AAPL');
    await evaluator.evaluate([quote('AAPL', 201, T1)], map);

    // Lo que hace la API al reactivar: reevalúa desde cero.
    await prisma.alert.update({
      where: { id: alert.id },
      data: {
        status: 'active',
        armed: true,
        armedAfterSession: null,
        lastValue: 150,
        // La API la reactiva con la última cotización observada (por debajo del umbral).
        lastEvaluatedAt: minutes(1),
        triggeredAt: null,
        triggeredValue: null,
      },
    });
    await evaluator.evaluate([quote('AAPL', 205, minutes(5))], map);

    expect(await notificationCount()).toBe(2);
    expect((await alertRow(alert.id)).status).toBe('triggered');
  });
});

describe('alerta en espera', () => {
  it('se arma cuando la condición deja de cumplirse y luego dispara', async () => {
    const alert = await createAlert('AAPL', { armed: false });
    const evaluator = evaluatorWith();
    const map = await ids('AAPL');

    await evaluator.evaluate([quote('AAPL', 205, T1)], map);
    expect(await alertRow(alert.id)).toMatchObject({
      status: 'active',
      armed: false,
      lastValue: 205,
    });
    expect(await notificationCount()).toBe(0);

    await evaluator.evaluate([quote('AAPL', 195, minutes(1))], map);
    expect(await alertRow(alert.id)).toMatchObject({
      status: 'active',
      armed: true,
      lastValue: 195,
    });

    await evaluator.evaluate([quote('AAPL', 201, minutes(2))], map);
    expect((await alertRow(alert.id)).status).toBe('triggered');
    expect(await notificationCount()).toBe(1);
  });

  it('el cambio % en espera se rearma en la sesión siguiente (la fecha se guarda como DATE)', async () => {
    const alert = await createAlert('AAPL', {
      kind: 'change_percent',
      threshold: '3',
      armed: false,
      armedAfterSession: new Date('2031-03-03T00:00:00.000Z'),
    });
    const evaluator = evaluatorWith();
    const map = await ids('AAPL');

    await evaluator.evaluate([quote('AAPL', 210, minutes(30), 4.2)], map);
    const sameSession = await alertRow(alert.id);
    expect(sameSession).toMatchObject({ status: 'active', armed: false });
    expect(sameSession.armedAfterSession?.toISOString().slice(0, 10)).toBe('2031-03-03');

    await evaluator.evaluate([quote('AAPL', 212, new Date('2031-03-04T16:00:00Z'), 3.4)], map);
    expect(await alertRow(alert.id)).toMatchObject({
      status: 'triggered',
      armed: true,
      armedAfterSession: null,
    });
  });
});

describe('primera observación de una alerta nunca observada (BD y Redis reales)', () => {
  it('ya cumplida: queda en espera en UNA escritura (valor, hora y armado) y no dispara ni publica', async () => {
    const alert = await createAlert('AAPL', { threshold: '300', lastEvaluatedAt: null });
    const spy = vi.spyOn(prisma.alert, 'updateMany');

    const report = await evaluatorWith().evaluate([quote('AAPL', 349, T1)], await ids('AAPL'));

    expect(report).toEqual({ evaluated: 1, triggered: 0, skipped: 0, failed: 0 });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    expect(await alertRow(alert.id)).toMatchObject({
      status: 'active',
      armed: false,
      armedAfterSession: null,
      lastValue: 349,
      lastEvaluatedAt: T1,
      triggeredAt: null,
    });
    expect(await notificationCount()).toBe(0);
    expect(await published(alert.id)).toEqual([]);
  });

  it('sin cumplir: queda armada con su valor y hora, y la segunda cotización que cruza sí dispara', async () => {
    const alert = await createAlert('AAPL', { threshold: '300', lastEvaluatedAt: null });
    const evaluator = evaluatorWith();
    const map = await ids('AAPL');

    await evaluator.evaluate([quote('AAPL', 290, T1)], map);
    expect(await alertRow(alert.id)).toMatchObject({
      status: 'active',
      armed: true,
      lastValue: 290,
      lastEvaluatedAt: T1,
    });

    await evaluator.evaluate([quote('AAPL', 305, minutes(1))], map);
    expect((await alertRow(alert.id)).status).toBe('triggered');
    expect(await published(alert.id)).toHaveLength(1);
  });

  it('cambio %: ya cumplida queda en espera con la sesión de esa cotización y dispara en la siguiente', async () => {
    const alert = await createAlert('AAPL', {
      kind: 'change_percent',
      threshold: '3',
      lastEvaluatedAt: null,
    });
    const evaluator = evaluatorWith();
    const map = await ids('AAPL');

    await evaluator.evaluate([quote('AAPL', 210, T1, 4.1)], map);
    const waiting = await alertRow(alert.id);
    expect(waiting).toMatchObject({ status: 'active', armed: false, lastValue: 4.1 });
    expect(waiting.armedAfterSession?.toISOString().slice(0, 10)).toBe('2031-03-03');
    expect(await notificationCount()).toBe(0);

    await evaluator.evaluate([quote('AAPL', 212, new Date('2031-03-04T16:00:00Z'), 3.5)], map);
    expect(await alertRow(alert.id)).toMatchObject({ status: 'triggered', armed: true });
    expect(await published(alert.id)).toHaveLength(1);
  });
});

describe('alerta tocada a mitad de la evaluación', () => {
  /** Un almacén que ejecuta `action` justo después de leer las alertas (el usuario actúa entonces). */
  function interrupted(action: () => Promise<void>): AlertEvaluationStore {
    return {
      listActive: async (instrumentIds) => {
        const alerts = await store.listActive(instrumentIds);
        await action();
        return alerts;
      },
      dailyCloses: (instrumentId, limit) => store.dailyCloses(instrumentId, limit),
      recordEvaluation: (alert, record) => store.recordEvaluation(alert, record),
      trigger: (alert, trigger) => store.trigger(alert, trigger),
    };
  }

  it('pausada: no dispara con la condición vieja ni guarda aviso', async () => {
    const alert = await createAlert('AAPL');
    const evaluator = evaluatorWith({
      store: interrupted(async () => {
        await prisma.alert.update({ where: { id: alert.id }, data: { status: 'paused' } });
      }),
    });

    const report = await evaluator.evaluate([quote('AAPL', 201, T1)], await ids('AAPL'));

    expect(report.triggered).toBe(0);
    expect(await alertRow(alert.id)).toMatchObject({
      status: 'paused',
      triggeredAt: null,
      lastValue: null,
    });
    expect(await notificationCount()).toBe(0);
    expect(await published(alert.id)).toEqual([]);
  });

  it('editada (nuevo umbral): no dispara con el umbral viejo; la siguiente cotización usa el nuevo', async () => {
    const alert = await createAlert('AAPL');
    const edit = async () => {
      await prisma.alert.update({ where: { id: alert.id }, data: { threshold: '300' } });
    };
    const map = await ids('AAPL');

    await evaluatorWith({ store: interrupted(edit) }).evaluate([quote('AAPL', 201, T1)], map);
    expect(await alertRow(alert.id)).toMatchObject({
      status: 'active',
      lastEvaluatedAt: OBSERVED_BEFORE,
    });
    expect(await notificationCount()).toBe(0);

    const evaluator = evaluatorWith();
    await evaluator.evaluate([quote('AAPL', 202, minutes(1))], map);
    expect((await alertRow(alert.id)).status).toBe('active');
    await evaluator.evaluate([quote('AAPL', 301, minutes(2))], map);
    expect((await alertRow(alert.id)).status).toBe('triggered');
    expect(await notificationCount()).toBe(1);
  });

  it('una evaluación sin disparo tampoco pisa una edición hecha entretanto', async () => {
    const alert = await createAlert('AAPL');
    const evaluator = evaluatorWith({
      store: interrupted(async () => {
        await prisma.alert.update({ where: { id: alert.id }, data: { direction: 'below' } });
      }),
    });

    await evaluator.evaluate([quote('AAPL', 150, T1)], await ids('AAPL'));

    expect(await alertRow(alert.id)).toMatchObject({ direction: 'below', lastValue: null });
  });

  it('borrada: no dispara, no deja aviso y no falla', async () => {
    const alert = await createAlert('AAPL');
    const evaluator = evaluatorWith({
      store: interrupted(async () => {
        await prisma.alert.delete({ where: { id: alert.id } });
      }),
    });

    const report = await evaluator.evaluate([quote('AAPL', 201, T1)], await ids('AAPL'));

    expect(report).toMatchObject({ triggered: 0, failed: 0 });
    expect(await notificationCount()).toBe(0);
  });

  it('el aviso de una alerta que se borra después se conserva sin alerta', async () => {
    const alert = await createAlert('AAPL');
    await evaluatorWith().evaluate([quote('AAPL', 201, T1)], await ids('AAPL'));

    await prisma.alert.delete({ where: { id: alert.id } });

    const [kept] = await prisma.notification.findMany();
    expect(kept?.alertId).toBeNull();
    expect(kept?.data).toMatchObject({ symbol: 'AAPL' });
  });
});

describe('cotizaciones viejas', () => {
  it('una cotización anterior a la última evaluada no dispara ni retrocede el estado', async () => {
    const alert = await createAlert('AAPL');
    const evaluator = evaluatorWith();
    const map = await ids('AAPL');
    await evaluator.evaluate([quote('AAPL', 150, minutes(10))], map);

    const report = await evaluator.evaluate([quote('AAPL', 999, minutes(5))], map);

    expect(report).toMatchObject({ evaluated: 0, skipped: 1 });
    const row = await alertRow(alert.id);
    expect(row).toMatchObject({ status: 'active', lastValue: 150 });
    expect(row.lastEvaluatedAt).toEqual(minutes(10));
    expect(await notificationCount()).toBe(0);
  });

  it('la misma cotización dos veces: la segunda se ignora', async () => {
    const alert = await createAlert('AAPL');
    const evaluator = evaluatorWith();
    const map = await ids('AAPL');
    await evaluator.evaluate([quote('AAPL', 150, T1)], map);

    const report = await evaluator.evaluate([quote('AAPL', 999, T1)], map);

    expect(report.skipped).toBe(1);
    expect((await alertRow(alert.id)).lastValue).toBe(150);
  });
});

describe('escrituras condicionales del almacén', () => {
  const trigger = (at: Date, value = 201) => ({
    value,
    at,
    armed: true,
    armedAfterSession: null,
    now: NOW,
    simulated: false,
    data: {
      condition: { kind: 'price' as const, direction: 'above' as const, threshold: '200' },
      symbol: 'AAPL',
      name: 'Apple',
      currency: 'USD',
      value,
      reference: 200,
      price: value,
      quotedAt: at.toISOString(),
    },
  });

  it('una evaluación igual o más antigua que la ya guardada no escribe ni retrocede el estado', async () => {
    const alert = await createAlert('AAPL');
    const [stale] = await store.listActive([await idOf('AAPL')]);
    // Otro evaluador guardó una cotización más reciente después de que esta leyera la alerta.
    const [fresh] = await store.listActive([await idOf('AAPL')]);
    expect(
      await store.recordEvaluation(fresh!, {
        value: 150,
        at: minutes(10),
        armed: true,
        armedAfterSession: null,
      }),
    ).toBe(true);

    const wrote = await store.recordEvaluation(stale!, {
      value: 999,
      at: minutes(5),
      armed: false,
      armedAfterSession: null,
    });

    expect(wrote).toBe(false);
    expect(await alertRow(alert.id)).toMatchObject({ lastValue: 150, armed: true });
  });

  it('un disparo con una lectura vieja (otra evaluación se adelantó) no dispara', async () => {
    const alert = await createAlert('AAPL');
    const [stale] = await store.listActive([await idOf('AAPL')]);
    const [fresh] = await store.listActive([await idOf('AAPL')]);
    await store.recordEvaluation(fresh!, {
      value: 150,
      at: minutes(10),
      armed: true,
      armedAfterSession: null,
    });

    expect(await store.trigger(stale!, trigger(minutes(5)))).toBeNull();

    expect((await alertRow(alert.id)).status).toBe('active');
    expect(await notificationCount()).toBe(0);
  });

  it('solo escribe si la alerta sigue active, aunque nadie haya tocado updated_at', async () => {
    const alert = await createAlert('AAPL');
    const [read] = await store.listActive([await idOf('AAPL')]);
    // Un cambio de estado por SQL directo no mueve `updated_at`: lo único que lo detecta es el estado.
    await prisma.$executeRawUnsafe(`UPDATE alerts SET status = 'paused' WHERE id = ${alert.id}`);

    expect(
      await store.recordEvaluation(read!, {
        value: 1,
        at: T1,
        armed: true,
        armedAfterSession: null,
      }),
    ).toBe(false);
    expect(await store.trigger(read!, trigger(T1))).toBeNull();
    expect(await alertRow(alert.id)).toMatchObject({ status: 'paused', lastValue: null });
  });

  it('si cambió el armado desde la lectura no dispara con el estado viejo', async () => {
    const alert = await createAlert('AAPL', { armed: false });
    const [read] = await store.listActive([await idOf('AAPL')]);
    await prisma.$executeRawUnsafe(`UPDATE alerts SET armed = true WHERE id = ${alert.id}`);

    expect(await store.trigger(read!, trigger(T1))).toBeNull();
    expect(await alertRow(alert.id)).toMatchObject({ status: 'active', armed: true });
  });

  it('una evaluación que no dispara no toca updated_at (no invalida a otros evaluadores)', async () => {
    const alert = await createAlert('AAPL');
    const before = (await alertRow(alert.id)).updatedAt;
    const [read] = await store.listActive([await idOf('AAPL')]);

    await store.recordEvaluation(read!, {
      value: 150,
      at: T1,
      armed: true,
      armedAfterSession: null,
    });

    expect((await alertRow(alert.id)).updatedAt).toEqual(before);
  });
});

describe('fallos', () => {
  it('si Redis falla al publicar, el aviso ya está en la BD y la alerta disparada; solo se registra', async () => {
    const alert = await createAlert('AAPL');
    const other = await createAlert('MSFT', { threshold: '100' });
    const failing: NotificationPublisher = {
      publish: async () => {
        throw new Error('Redis caído');
      },
    };

    const report = await evaluatorWith({ publisher: failing }).evaluate(
      [quote('AAPL', 201, T1), quote('MSFT', 101, T1)],
      await ids('AAPL', 'MSFT'),
    );

    expect(report).toMatchObject({ triggered: 2, failed: 0 });
    expect((await alertRow(alert.id)).status).toBe('triggered');
    expect((await alertRow(other.id)).status).toBe('triggered');
    expect(await notificationCount()).toBe(2);
    expect(logger.text('warn')).toContain('ya está guardado, pero no se pudo publicar');
    expect(await published(alert.id)).toEqual([]);
  });

  it('el aviso y el cambio de estado son una sola transacción: si guardar el aviso falla, la alerta sigue activa', async () => {
    const alert = await createAlert('AAPL');
    // Una restricción que rechaza TODA fila nueva de `notifications` (aunque no valida las existentes).
    await prisma.$executeRawUnsafe(
      'ALTER TABLE notifications ADD CONSTRAINT zz_test_fail CHECK (false) NOT VALID',
    );
    const map = await ids('AAPL');

    const failed = await evaluatorWith().evaluate([quote('AAPL', 201, T1)], map);

    expect(failed).toMatchObject({ triggered: 0, failed: 1 });
    expect(await alertRow(alert.id)).toMatchObject({
      status: 'active',
      armed: true,
      triggeredAt: null,
      lastEvaluatedAt: OBSERVED_BEFORE,
    });
    expect(await notificationCount()).toBe(0);

    // Arreglado el problema, la siguiente cotización la dispara (una sola vez).
    await prisma.$executeRawUnsafe('ALTER TABLE notifications DROP CONSTRAINT zz_test_fail');
    await evaluatorWith().evaluate([quote('AAPL', 202, minutes(1))], map);
    expect((await alertRow(alert.id)).status).toBe('triggered');
    expect(await notificationCount()).toBe(1);
  });

  it('un instrumento sin cotización o sin alertas activas no cuesta ni una escritura', async () => {
    await createAlert('AAPL');
    const spy = vi.spyOn(prisma.alert, 'updateMany');

    const report = await evaluatorWith().evaluate([quote('MSFT', 100, T1)], await ids('MSFT'));

    expect(report).toEqual({ evaluated: 0, triggered: 0, skipped: 0, failed: 0 });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('velas diarias reales', () => {
  async function seedCloses(symbol: string, closes: number[]) {
    const instrumentId = await idOf(symbol);
    const end = Date.UTC(2031, 2, 2); // el lunes anterior a la cotización
    await new PrismaCandleStore(prisma).upsert(
      '1d',
      instrumentId,
      closes.map((close, index) => ({
        time: (end - (closes.length - 1 - index) * 86_400_000) / 1000,
        open: close,
        high: close,
        low: close,
        close,
        volume: 1,
      })),
    );
  }

  it('media móvil: lee los cierres guardados (una consulta por instrumento) y añade la cotización como sesión en curso', async () => {
    await seedCloses(
      'AAPL',
      Array.from({ length: 30 }, () => 100),
    );
    const alert = await createAlert('AAPL', { kind: 'sma', threshold: null, period: 20 });
    await createAlert('AAPL', { kind: 'sma', threshold: null, period: 50, direction: 'below' });
    await createAlert('AAPL', { threshold: '9999' });
    const spy = vi.spyOn(prisma.candle1d, 'findMany');
    const evaluator = evaluatorWith();
    const map = await ids('AAPL');

    await evaluator.evaluate([quote('AAPL', 99, T1)], map);
    expect(spy).toHaveBeenCalledTimes(1);
    await evaluator.evaluate([quote('AAPL', 110, minutes(1))], map);

    expect((await alertRow(alert.id)).status).toBe('triggered');
    const [notification] = await prisma.notification.findMany();
    expect(notification?.data).toMatchObject({ value: 110, reference: 100.5 });
    spy.mockRestore();
  });

  it('RSI sobre los cierres guardados: una caída sostenida lo lleva por debajo de 30', async () => {
    await seedCloses(
      'AAPL',
      Array.from({ length: 60 }, (_, i) => 200 - i),
    );
    const alert = await createAlert('AAPL', {
      kind: 'rsi',
      direction: 'below',
      threshold: '30',
      period: 14,
    });

    await evaluatorWith().evaluate([quote('AAPL', 138, T1)], await ids('AAPL'));

    expect((await alertRow(alert.id)).status).toBe('triggered');
  });

  it('las de precio no leen velas', async () => {
    await createAlert('AAPL');
    const spy = vi.spyOn(prisma.candle1d, 'findMany');

    await evaluatorWith().evaluate([quote('AAPL', 100, T1)], await ids('AAPL'));

    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('un solo punto de evaluación: tras escribir las cotizaciones del sink', () => {
  const SESSION = new Date('2031-03-03T16:00:00Z'); // lunes, 11:00 en Nueva York

  function pipeline() {
    const provider = new MockMarketDataProvider({ now: () => SESSION });
    const quoteStore = new PrismaQuoteStore(prisma);
    const sink = new EvaluatingQuoteSink(
      new RedisQuoteSink(redis, quoteStore, () => SESSION, TEST_CHANNELS.quotes),
      evaluatorWith(),
      logger,
    );
    const instruments = new PrismaInstrumentStore(prisma);
    const context = { logger, now: () => SESSION, isStopping: () => false };
    return { provider, quoteStore, sink, instruments, context };
  }

  it('quotes-poll evalúa las alertas con las cotizaciones recién escritas', async () => {
    const { provider, quoteStore, sink, instruments, context } = pipeline();
    await prisma.instrument.update({ where: { symbol: 'AAPL' }, data: { isTracked: true } });
    const alert = await createAlert('AAPL', { threshold: '1' });
    const handler = new QuotesPollHandler({
      ...context,
      provider,
      instruments,
      quotes: quoteStore,
      sink,
      getStaleAfterSeconds: () => 10,
    });

    await handler.run({});

    expect((await alertRow(alert.id)).status).toBe('triggered');
    expect(await notificationCount()).toBe(1);
    expect(await redis.get('quote:AAPL')).not.toBeNull();
    // Un segundo sondeo (misma cotización o posterior) no vuelve a disparar.
    await handler.run({});
    expect(await notificationCount()).toBe(1);
    await prisma.instrument.update({ where: { symbol: 'AAPL' }, data: { isTracked: false } });
  });

  it('la cotización diaria de los ETF irlandeses (daily-sync irish) también evalúa', async () => {
    const { provider, sink, instruments, context } = pipeline();
    await prisma.instrument.update({ where: { symbol: 'CSPX.L' }, data: { isTracked: true } });
    const alert = await createAlert('CSPX.L', { threshold: '1' });
    const handler = new DailySyncHandler({
      ...context,
      provider,
      instruments,
      candles: new PrismaCandleStore(prisma),
      sink,
      getDailyOnlySymbols: () => [],
      marker: new RedisDailySyncMarker(redis, context.logger),
      dataKind: 'mock',
      retryGuard: new RedisHistoryRetryGuard(redis, context.logger),
    });

    await handler.run({ scope: 'irish' });

    expect((await alertRow(alert.id)).status).toBe('triggered');
    expect(await notificationCount()).toBe(1);
    await prisma.instrument.update({ where: { symbol: 'CSPX.L' }, data: { isTracked: false } });
  });
});
