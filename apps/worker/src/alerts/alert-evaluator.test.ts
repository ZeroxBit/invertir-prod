import { evaluateAlert, observeAlert, type DailyClose } from '@invertir/alerts';
import type { AlertCondition, Quote } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FakeAlertEvaluationStore,
  FakeInstrumentStore,
  FakeNotificationPublisher,
  OBSERVED_EARLIER,
  recordingLogger,
} from '../../test/helpers/fakes';
import { AlertEvaluator } from './alert-evaluator';

// Las funciones del paquete lanzan RangeError con datos mal formados (cierres desordenados, fecha
// inválida): se envuelven para poder provocarlo y comprobar que no tumba la pasada.
vi.mock('@invertir/alerts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@invertir/alerts')>();
  return {
    ...actual,
    observeAlert: vi.fn(actual.observeAlert),
    evaluateAlert: vi.fn(actual.evaluateAlert),
  };
});

/** Lunes 2026-11-30, 11:00 en Nueva York: sesión abierta. */
const T1 = new Date('2026-11-30T16:00:00.000Z');
const minutes = (count: number) => new Date(T1.getTime() + count * 60_000);
const NOW = new Date('2026-11-30T16:05:00.000Z');

const above = (threshold: string): AlertCondition => ({
  kind: 'price',
  direction: 'above',
  threshold,
});
const below = (threshold: string): AlertCondition => ({
  kind: 'price',
  direction: 'below',
  threshold,
});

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

/** Cierres diarios `YYYY-MM-DD` consecutivos que terminan el 2026-11-27 (el viernes anterior). */
function closesOf(values: number[]): DailyClose[] {
  const end = Date.UTC(2026, 10, 27);
  return values.map((close, index) => ({
    date: new Date(end - (values.length - 1 - index) * 86_400_000).toISOString().slice(0, 10),
    close,
  }));
}

function setup(options: { simulated?: boolean } = {}) {
  const instruments = new FakeInstrumentStore();
  instruments.seed([
    { symbol: 'AAPL', type: 'stock' },
    { symbol: 'MSFT', type: 'stock' },
    { symbol: 'EUR/USD', type: 'forex' },
  ]);
  const store = new FakeAlertEvaluationStore(instruments);
  const publisher = new FakeNotificationPublisher();
  const logger = recordingLogger();
  const build = () =>
    new AlertEvaluator({
      store,
      publisher,
      isSimulated: async () => options.simulated ?? false,
      now: () => NOW,
      logger,
    });
  const evaluator = build();
  const ids = () => new Map(['AAPL', 'MSFT', 'EUR/USD'].map((s) => [s, instruments.idOf(s)]));
  const run = (...quotes: Quote[]) => evaluator.evaluate(quotes, ids());
  return { instruments, store, publisher, logger, evaluator, build, ids, run };
}

describe('AlertEvaluator: disparo único', () => {
  it('dispara al cruzar: pasa a triggered, guarda el aviso y lo publica', async () => {
    const { store, publisher, run } = setup();
    const id = store.add('AAPL', above('200'));

    const report = await run(quote('AAPL', 201.5, T1, 1.2));

    expect(report).toEqual({ evaluated: 1, triggered: 1, skipped: 0, failed: 0 });
    expect(store.get(id)).toMatchObject({
      status: 'triggered',
      triggeredAt: NOW,
      triggeredValue: 201.5,
      lastValue: 201.5,
      lastEvaluatedAt: T1,
    });
    expect(store.notifications).toHaveLength(1);
    expect(store.notifications[0]?.data).toEqual({
      condition: above('200'),
      symbol: 'AAPL',
      name: 'AAPL Inc.',
      currency: 'USD',
      value: 201.5,
      reference: 200,
      price: 201.5,
      quotedAt: T1.toISOString(),
    });
    expect(publisher.published).toEqual([
      {
        id: store.notifications[0]?.id,
        alertId: id,
        data: store.notifications[0]?.data,
        simulated: false,
        createdAt: NOW.toISOString(),
        readAt: null,
      },
    ]);
  });

  it('con cotizaciones repetidas o posteriores solo dispara una vez', async () => {
    const { store, publisher, run } = setup();
    store.add('AAPL', above('200'));

    await run(quote('AAPL', 201, T1));
    await run(quote('AAPL', 201, T1));
    await run(quote('AAPL', 205, minutes(1)));
    await run(quote('AAPL', 210, minutes(2)));

    expect(store.notifications).toHaveLength(1);
    expect(publisher.published).toHaveLength(1);
  });

  it('con dos evaluaciones simultáneas de la misma cotización solo una dispara', async () => {
    const { store, publisher, build, ids } = setup();
    store.add('AAPL', above('200'));
    const [first, second] = [build(), build()];

    const reports = await Promise.all([
      first.evaluate([quote('AAPL', 201, T1)], ids()),
      second.evaluate([quote('AAPL', 201, T1)], ids()),
    ]);

    expect(reports.reduce((total, report) => total + report.triggered, 0)).toBe(1);
    expect(store.notifications).toHaveLength(1);
    expect(publisher.published).toHaveLength(1);
  });

  it('con dos evaluaciones simultáneas de cotizaciones distintas tampoco dispara dos veces', async () => {
    const { store, build, ids } = setup();
    store.add('AAPL', above('200'));

    await Promise.all([
      build().evaluate([quote('AAPL', 201, T1)], ids()),
      build().evaluate([quote('AAPL', 202, minutes(1))], ids()),
    ]);

    expect(store.notifications).toHaveLength(1);
  });

  it('tras reiniciar (otro evaluador con el mismo almacén) no vuelve a disparar', async () => {
    const { store, publisher, build, ids } = setup();
    store.add('AAPL', above('200'));
    await build().evaluate([quote('AAPL', 201, T1)], ids());

    // El worker se reinicia y recibe la misma cotización, y luego otra posterior.
    const restarted = build();
    await restarted.evaluate([quote('AAPL', 201, T1)], ids());
    await restarted.evaluate([quote('AAPL', 215, minutes(5))], ids());

    expect(store.notifications).toHaveLength(1);
    expect(publisher.published).toHaveLength(1);
  });

  it('una alerta reactivada (otra vez active y armada) puede volver a dispararse', async () => {
    const { store, run } = setup();
    const id = store.add('AAPL', above('200'));
    await run(quote('AAPL', 201, T1));
    // La API reactiva con el precio de la última cotización observada (T1+1 min) por debajo del umbral.
    Object.assign(store.get(id), {
      status: 'active',
      armed: true,
      lastEvaluatedAt: minutes(1),
      lastValue: 150,
      version: 99,
    });

    await run(quote('AAPL', 202, minutes(3)));

    expect(store.notifications).toHaveLength(2);
  });

  it('solo dispara las alertas cuya condición se cumple y evalúa todas las del instrumento', async () => {
    const { store, run } = setup();
    const hit = store.add('AAPL', above('200'));
    const miss = store.add('AAPL', above('250'));
    const down = store.add('AAPL', below('100'));

    const report = await run(quote('AAPL', 201, T1));

    expect(report).toMatchObject({ evaluated: 3, triggered: 1 });
    expect(store.get(hit).status).toBe('triggered');
    expect(store.get(miss)).toMatchObject({
      status: 'active',
      lastValue: 201,
      lastEvaluatedAt: T1,
    });
    expect(store.get(down)).toMatchObject({ status: 'active', lastValue: 201 });
  });

  it('ignora las pausadas y las ya disparadas, y las de instrumentos sin cotización', async () => {
    const { store, publisher, run } = setup();
    store.add('AAPL', above('200'), { status: 'paused' });
    store.add('AAPL', above('200'), { status: 'triggered' });
    store.add('MSFT', above('200'));

    const report = await run(quote('AAPL', 201, T1));

    expect(report).toEqual({ evaluated: 0, triggered: 0, skipped: 0, failed: 0 });
    expect(publisher.published).toEqual([]);
  });
});

describe('AlertEvaluator: alerta en espera', () => {
  it('en espera hasta que la condición deje de cumplirse; entonces se arma y luego dispara', async () => {
    const { store, publisher, run } = setup();
    const id = store.add('AAPL', above('100'), { armed: false });

    await run(quote('AAPL', 105, T1));
    expect(store.get(id)).toMatchObject({ status: 'active', armed: false, lastValue: 105 });
    expect(store.notifications).toHaveLength(0);

    await run(quote('AAPL', 95, minutes(1)));
    expect(store.get(id)).toMatchObject({ status: 'active', armed: true, lastValue: 95 });

    await run(quote('AAPL', 101, minutes(2)));
    expect(store.get(id).status).toBe('triggered');
    expect(store.notifications).toHaveLength(1);
    expect(publisher.published).toHaveLength(1);
  });

  it('el cambio % en espera se rearma solo en la sesión siguiente y dispara', async () => {
    const { store, run } = setup();
    const id = store.add(
      'AAPL',
      { kind: 'change_percent', direction: 'above', threshold: '3' },
      { armed: false, armedAfterSession: '2026-11-30' },
    );

    // Misma sesión: sigue en espera aunque el cambio % siga por encima.
    await run(quote('AAPL', 210, minutes(30), 4.1));
    expect(store.get(id)).toMatchObject({ armed: false, armedAfterSession: '2026-11-30' });
    expect(store.notifications).toHaveLength(0);

    // Sesión siguiente (2026-12-01): se arma y se dispara.
    await run(quote('AAPL', 212, new Date('2026-12-01T16:00:00Z'), 3.5));
    expect(store.get(id)).toMatchObject({
      status: 'triggered',
      armed: true,
      armedAfterSession: null,
    });
    expect(store.notifications).toHaveLength(1);
  });
});

describe('AlertEvaluator: alerta tocada a mitad de la evaluación', () => {
  it('pausada entre la lectura y la escritura: no dispara ni guarda nada', async () => {
    const { store, publisher, logger, run } = setup();
    const id = store.add('AAPL', above('200'));
    store.beforeWrite = (alertId) => store.edit(alertId, { status: 'paused' });

    const report = await run(quote('AAPL', 201, T1));

    expect(report.triggered).toBe(0);
    expect(store.get(id)).toMatchObject({ status: 'paused', triggeredAt: null, lastValue: null });
    expect(store.notifications).toEqual([]);
    expect(publisher.published).toEqual([]);
    expect(logger.text('log')).not.toContain('disparada');
  });

  it('editada (otra condición): no dispara con la condición vieja; la nueva se evalúa con la siguiente cotización', async () => {
    const { store, run } = setup();
    const id = store.add('AAPL', above('200'));
    store.beforeWrite = (alertId) => {
      store.edit(alertId, { condition: above('300') });
      store.beforeWrite = undefined;
    };

    await run(quote('AAPL', 201, T1));
    expect(store.get(id)).toMatchObject({ status: 'active', triggeredAt: null });
    expect(store.notifications).toEqual([]);

    await run(quote('AAPL', 202, minutes(1)));
    expect(store.get(id)).toMatchObject({ status: 'active', lastValue: 202 });
    await run(quote('AAPL', 301, minutes(2)));
    expect(store.get(id).status).toBe('triggered');
  });

  it('borrada entre la lectura y la escritura: no dispara y no falla', async () => {
    const { store, publisher, run } = setup();
    const id = store.add('AAPL', above('200'));
    store.beforeWrite = (alertId) => store.remove(alertId);

    const report = await run(quote('AAPL', 201, T1));

    expect(report.failed).toBe(0);
    expect(store.alerts.has(id)).toBe(false);
    expect(publisher.published).toEqual([]);
  });

  it('una evaluación que no dispara tampoco pisa una edición hecha entretanto', async () => {
    const { store, run } = setup();
    const id = store.add('AAPL', above('200'));
    store.beforeWrite = (alertId) => store.edit(alertId, { condition: below('50') });

    await run(quote('AAPL', 150, T1));

    expect(store.get(id)).toMatchObject({ lastValue: null, lastEvaluatedAt: OBSERVED_EARLIER });
  });
});

describe('AlertEvaluator: cotizaciones viejas o repetidas', () => {
  it('una cotización más antigua que la última evaluada no dispara ni retrocede el estado', async () => {
    const { store, run } = setup();
    const id = store.add('AAPL', above('200'));
    await run(quote('AAPL', 150, minutes(10)));

    const report = await run(quote('AAPL', 999, minutes(5)));

    expect(report).toMatchObject({ evaluated: 0, triggered: 0, skipped: 1 });
    expect(store.get(id)).toMatchObject({
      status: 'active',
      lastValue: 150,
      lastEvaluatedAt: minutes(10),
    });
    expect(store.notifications).toEqual([]);
  });

  it('una cotización con el mismo instante que la última evaluada se ignora', async () => {
    const { store, run } = setup();
    const id = store.add('AAPL', above('200'));
    await run(quote('AAPL', 150, T1));

    const report = await run(quote('AAPL', 999, T1));

    expect(report.skipped).toBe(1);
    expect(store.get(id)).toMatchObject({ status: 'active', lastValue: 150 });
  });

  it('una alerta recién creada o reactivada (sin evaluar) acepta cualquier cotización', async () => {
    const { store, run } = setup();
    const id = store.add('AAPL', above('200'), { lastEvaluatedAt: null });

    await run(quote('AAPL', 150, new Date('2020-01-01T00:00:00Z')));

    expect(store.get(id).lastValue).toBe(150);
  });

  it('una cotización sin fecha válida no se evalúa y se avisa', async () => {
    const { store, logger, run } = setup();
    store.add('AAPL', above('200'));

    const report = await run({ ...quote('AAPL', 201, T1), updatedAt: 'ayer' });

    expect(report).toMatchObject({ triggered: 0, failed: 1 });
    expect(logger.text('warn')).toContain('no trae una fecha válida');
  });
});

describe('AlertEvaluator: primera observación de una alerta (nunca observada)', () => {
  // Una alerta creada sobre un valor sin datos queda armada y con `lastEvaluatedAt` nulo. Con el
  // mercado cerrado su primera cotización es la del último cierre (viernes 2026-11-27). Esa primera
  // observación decide el estado inicial, como al crearla: nunca dispara.
  const CLOSE = new Date('2026-11-27T21:00:00.000Z');
  const NEVER = { lastEvaluatedAt: null } as const;

  it('sin cumplir: queda armada y guarda el valor y la hora del cierre', async () => {
    const { store, run } = setup();
    const id = store.add('AAPL', above('200'), NEVER);

    const report = await run(quote('AAPL', 150, CLOSE));

    expect(report).toMatchObject({ evaluated: 1, triggered: 0, skipped: 0 });
    expect(store.get(id)).toMatchObject({
      status: 'active',
      armed: true,
      armedAfterSession: null,
      lastValue: 150,
      lastEvaluatedAt: CLOSE,
    });
    expect(store.notifications).toHaveLength(0);
  });

  it('ya cumplida: queda en espera, guarda el valor y NO dispara ni publica', async () => {
    const { store, publisher, run } = setup();
    const id = store.add('AAPL', above('200'), NEVER);

    const report = await run(quote('AAPL', 349, CLOSE));

    expect(report).toEqual({ evaluated: 1, triggered: 0, skipped: 0, failed: 0 });
    expect(store.get(id)).toMatchObject({
      status: 'active',
      armed: false,
      armedAfterSession: null,
      lastValue: 349,
      lastEvaluatedAt: CLOSE,
      triggeredAt: null,
    });
    expect(store.notifications).toHaveLength(0);
    expect(publisher.published).toEqual([]);
  });

  it('en espera por esa primera observación: se arma al dejar de cumplirse y dispara al cruzar', async () => {
    const { store, run } = setup();
    const id = store.add('AAPL', above('300'), NEVER);
    await run(quote('AAPL', 349, CLOSE));

    // Sigue por encima: nada.
    await run(quote('AAPL', 351, T1));
    expect(store.get(id)).toMatchObject({ armed: false, status: 'active', lastValue: 351 });

    // Baja del umbral: se arma.
    await run(quote('AAPL', 290, minutes(1)));
    expect(store.get(id)).toMatchObject({ armed: true, status: 'active' });

    // Vuelve a cruzar: ahora sí dispara.
    await run(quote('AAPL', 305, minutes(2)));
    expect(store.get(id).status).toBe('triggered');
    expect(store.notifications).toHaveLength(1);
  });

  it('con una observación previa (lastEvaluatedAt con valor) sí dispara con la cotización que cumple', async () => {
    const { store, run } = setup();
    const id = store.add('AAPL', above('300'), { lastEvaluatedAt: OBSERVED_EARLIER });

    const report = await run(quote('AAPL', 349, CLOSE));

    expect(report).toMatchObject({ evaluated: 1, triggered: 1 });
    expect(store.get(id)).toMatchObject({ status: 'triggered', lastEvaluatedAt: CLOSE });
    expect(store.notifications).toHaveLength(1);
  });

  it('cambio %: ya cumplida queda en espera hasta la sesión siguiente a la de esa cotización', async () => {
    const { store, run } = setup();
    const id = store.add(
      'AAPL',
      { kind: 'change_percent', direction: 'above', threshold: '3' },
      NEVER,
    );

    // Viernes 2026-11-27 (sesión de la cotización, no la fecha de hoy): +4,1 % ya cumple.
    await run(quote('AAPL', 210, CLOSE, 4.1));
    expect(store.get(id)).toMatchObject({
      status: 'active',
      armed: false,
      armedAfterSession: '2026-11-27',
      lastValue: 4.1,
      lastEvaluatedAt: CLOSE,
    });
    expect(store.notifications).toHaveLength(0);

    // Lunes (otra sesión) por encima: se arma y dispara.
    await run(quote('AAPL', 212, T1, 3.5));
    expect(store.get(id)).toMatchObject({
      status: 'triggered',
      armed: true,
      armedAfterSession: null,
    });
    expect(store.notifications).toHaveLength(1);
  });

  it('cambio %: sin cumplir queda armada y no recuerda ninguna sesión', async () => {
    const { store, run } = setup();
    const id = store.add(
      'AAPL',
      { kind: 'change_percent', direction: 'above', threshold: '3' },
      NEVER,
    );

    await run(quote('AAPL', 150, CLOSE, 1.2));

    expect(store.get(id)).toMatchObject({ armed: true, armedAfterSession: null, lastValue: 1.2 });
  });

  it('RSI y media: la primera observación con cierres suficientes también queda en espera', async () => {
    const { store, instruments, run } = setup();
    store.closes.set(instruments.idOf('AAPL'), closesOf(Array.from({ length: 25 }, () => 100)));
    const sma = store.add('AAPL', { kind: 'sma', direction: 'above', period: 20 }, NEVER);
    const rsi = store.add('AAPL', { kind: 'rsi', direction: 'above', threshold: '60' }, NEVER);

    const report = await run(quote('AAPL', 150, CLOSE));

    expect(report).toMatchObject({ evaluated: 2, triggered: 0 });
    expect(store.get(sma)).toMatchObject({
      armed: false,
      status: 'active',
      lastEvaluatedAt: CLOSE,
    });
    expect(store.get(rsi)).toMatchObject({
      armed: false,
      status: 'active',
      lastEvaluatedAt: CLOSE,
    });
    expect(store.notifications).toHaveLength(0);
  });

  it('sin cierres suficientes sigue sin observar y la siguiente cotización con datos decide', async () => {
    const { store, instruments, run } = setup();
    const id = store.add('AAPL', { kind: 'sma', direction: 'above', period: 20 }, NEVER);

    await run(quote('AAPL', 150, CLOSE));
    expect(store.get(id)).toMatchObject({ armed: true, lastValue: null, lastEvaluatedAt: null });

    store.closes.set(instruments.idOf('AAPL'), closesOf(Array.from({ length: 25 }, () => 100)));
    await run(quote('AAPL', 150, T1));
    expect(store.get(id)).toMatchObject({ armed: false, status: 'active', lastEvaluatedAt: T1 });
    expect(store.notifications).toHaveLength(0);
  });
});

describe('AlertEvaluator: fallos', () => {
  it('si Redis falla al publicar, el aviso ya está en la BD y solo se registra', async () => {
    const { store, publisher, logger, run } = setup();
    const id = store.add('AAPL', above('200'));
    const other = store.add('MSFT', above('100'));
    publisher.failWith = new Error('Redis caído');

    const report = await run(quote('AAPL', 201, T1), quote('MSFT', 101, T1));

    // Las dos alertas se dispararon y se guardaron aunque Redis no respondió.
    expect(report).toMatchObject({ triggered: 2, failed: 0 });
    expect(store.get(id).status).toBe('triggered');
    expect(store.get(other).status).toBe('triggered');
    expect(store.notifications).toHaveLength(2);
    expect(logger.text('warn')).toContain('ya está guardado, pero no se pudo publicar');
    expect(logger.text('warn')).toContain('Redis caído');
  });

  it('el fallo de una alerta no impide evaluar las demás', async () => {
    const { store, logger, run } = setup();
    const broken = store.add('AAPL', above('300'));
    const good = store.add('AAPL', above('200'));
    store.failWriteFor.set(broken, new Error('fallo de la BD'));

    const report = await run(quote('AAPL', 201, T1));

    expect(report).toMatchObject({ evaluated: 1, triggered: 1, failed: 1 });
    expect(store.get(good).status).toBe('triggered');
    expect(logger.text('warn')).toContain(`Alerta ${broken} (AAPL): no se pudo evaluar`);
  });

  it('un RangeError del paquete (cierres desordenados) en una alerta no impide evaluar las demás', async () => {
    const { store, instruments, logger, run } = setup();
    store.closes.set(instruments.idOf('AAPL'), closesOf(Array.from({ length: 25 }, () => 100)));
    const sma = store.add('AAPL', { kind: 'sma', direction: 'above', period: 20 });
    const price = store.add('AAPL', above('200'));
    const other = store.add('MSFT', above('100'));
    vi.mocked(observeAlert).mockImplementationOnce(() => {
      throw new RangeError('los cierres no están en orden ascendente');
    });

    const report = await run(quote('AAPL', 201, T1), quote('MSFT', 101, T1));

    expect(report).toMatchObject({ triggered: 2, failed: 1 });
    expect(store.get(price).status).toBe('triggered');
    expect(store.get(other).status).toBe('triggered');
    expect(store.get(sma)).toMatchObject({ status: 'active', lastEvaluatedAt: OBSERVED_EARLIER });
    expect(logger.text('warn')).toContain(
      `Alerta ${sma} (AAPL): no se pudo evaluar: RangeError: los cierres no están en orden ascendente`,
    );
  });

  it('un RangeError de la máquina de estados en una alerta tampoco tumba la pasada', async () => {
    const { store, run } = setup();
    const first = store.add('AAPL', above('300'));
    const second = store.add('AAPL', above('200'));
    vi.mocked(evaluateAlert).mockImplementationOnce(() => {
      throw new RangeError('fecha de sesión inválida');
    });

    const report = await run(quote('AAPL', 201, T1));

    expect(report).toMatchObject({ evaluated: 1, triggered: 1, failed: 1 });
    expect(store.get(first).status).toBe('active');
    expect(store.get(second).status).toBe('triggered');
  });

  it('si no se puede leer la lista de alertas, no lanza', async () => {
    const { store, logger, run } = setup();
    store.add('AAPL', above('200'));
    store.failListWith = new Error('conexión perdida');

    await expect(run(quote('AAPL', 201, T1))).resolves.toMatchObject({ failed: 1 });

    expect(logger.text('warn')).toContain('No se pudieron evaluar las alertas');
  });

  it('si no se pueden leer las velas diarias, las de precio siguen y las de media se omiten', async () => {
    const { store, logger, run } = setup();
    const price = store.add('AAPL', above('200'));
    store.add('AAPL', { kind: 'sma', direction: 'above', period: 20 });
    store.failClosesWith = new Error('conexión perdida');

    const report = await run(quote('AAPL', 201, T1));

    expect(store.get(price).status).toBe('triggered');
    expect(report.skipped).toBe(1);
    expect(logger.text('warn')).toContain('No se pudieron leer las velas diarias de AAPL');
  });

  it('sin cotizaciones no consulta nada', async () => {
    const { store, evaluator, ids } = setup();
    store.add('AAPL', above('200'));

    const report = await evaluator.evaluate([], ids());
    const unknown = await evaluator.evaluate([quote('ZZZ', 1, T1)], ids());

    expect(report).toEqual({ evaluated: 0, triggered: 0, skipped: 0, failed: 0 });
    expect(unknown).toEqual(report);
  });
});

describe('AlertEvaluator: velas diarias', () => {
  it('lee las velas una vez por instrumento y solo si una alerta las necesita', async () => {
    const { store, instruments, run } = setup();
    store.closes.set(instruments.idOf('AAPL'), closesOf(Array.from({ length: 60 }, () => 100)));
    store.add('AAPL', above('200'));
    store.add('AAPL', { kind: 'sma', direction: 'above', period: 20 });
    store.add('AAPL', { kind: 'sma', direction: 'below', period: 50 });
    store.add('MSFT', above('200'));

    await run(quote('AAPL', 100, T1), quote('MSFT', 100, T1));

    // MSFT solo tiene una alerta de precio: no necesita velas. AAPL pide las de la media de 50.
    expect(store.closesQueries).toEqual([{ instrumentId: instruments.idOf('AAPL'), limit: 50 }]);
  });

  it('el RSI pide las 300 velas del análisis técnico', async () => {
    const { store, instruments, run } = setup();
    store.closes.set(
      instruments.idOf('AAPL'),
      closesOf(Array.from({ length: 300 }, (_, i) => 100 + (i % 7))),
    );
    store.add('AAPL', { kind: 'rsi', direction: 'below', threshold: '30' });

    await run(quote('AAPL', 100, T1));

    expect(store.closesQueries).toEqual([{ instrumentId: instruments.idOf('AAPL'), limit: 300 }]);
  });

  it('las de precio y cambio % nunca consultan velas', async () => {
    const { store, run } = setup();
    store.add('AAPL', above('200'));
    store.add('AAPL', { kind: 'change_percent', direction: 'below', threshold: '-3' });

    await run(quote('AAPL', 100, T1));

    expect(store.closesQueries).toEqual([]);
  });

  it('media móvil: el precio cruza por encima de la media de 20 sesiones (con la cotización como sesión en curso)', async () => {
    const { store, instruments, run } = setup();
    store.closes.set(instruments.idOf('AAPL'), closesOf(Array.from({ length: 25 }, () => 100)));
    const id = store.add('AAPL', { kind: 'sma', direction: 'above', period: 20 });

    await run(quote('AAPL', 99, T1));
    expect(store.get(id)).toMatchObject({ status: 'active', lastValue: 99 });

    await run(quote('AAPL', 110, minutes(1)));

    expect(store.get(id).status).toBe('triggered');
    // La media de las últimas 20: 19 cierres de 100 y el precio actual (la sesión en curso).
    expect(store.notifications[0]?.data).toMatchObject({
      value: 110,
      reference: 100.5,
      price: 110,
    });
  });

  it('RSI: una caída sostenida lo lleva por debajo del nivel y dispara', async () => {
    const { store, instruments, run } = setup();
    store.closes.set(
      instruments.idOf('AAPL'),
      closesOf(Array.from({ length: 40 }, (_, i) => 160 - i)),
    );
    const id = store.add('AAPL', { kind: 'rsi', direction: 'below', threshold: '30' });

    await run(quote('AAPL', 118, T1));

    expect(store.get(id).status).toBe('triggered');
    const data = store.notifications[0]?.data;
    expect(data?.value).toBeLessThan(30);
    expect(data?.reference).toBe(30);
  });

  it('sin cierres suficientes (menos de los que pide la media) no se evalúa ni se guarda nada', async () => {
    const { store, instruments, run } = setup();
    store.closes.set(instruments.idOf('AAPL'), closesOf([100, 101, 102]));
    const id = store.add(
      'AAPL',
      { kind: 'sma', direction: 'above', period: 200 },
      { lastEvaluatedAt: null },
    );

    const report = await run(quote('AAPL', 500, T1));

    expect(report).toMatchObject({ evaluated: 0, triggered: 0, skipped: 1 });
    // Sigue sin observar: la primera observación válida decidirá su estado inicial.
    expect(store.get(id)).toMatchObject({ armed: true, lastValue: null, lastEvaluatedAt: null });
  });
});

describe('AlertEvaluator: aviso', () => {
  it('con datos del mock el aviso va marcado como simulado', async () => {
    const { store, publisher, run } = setup({ simulated: true });
    store.add('AAPL', above('200'));

    await run(quote('AAPL', 201, T1));

    expect(store.notifications[0]?.simulated).toBe(true);
    expect(publisher.published[0]?.simulated).toBe(true);
  });

  it('el log lleva la frase de la condición (la misma que la web) y avisa de los datos simulados', async () => {
    const { store, logger, run } = setup({ simulated: true });
    const id = store.add('AAPL', above('200'));

    await run(quote('AAPL', 201, T1));

    expect(logger.text('log')).toContain(
      `Alerta ${id} disparada en AAPL: Precio por encima de 200 USD (valor 201; datos simulados)`,
    );
  });

  it('las divisas se evalúan igual (24 h, sesión por fecha UTC)', async () => {
    const { store, run } = setup();
    const id = store.add('EUR/USD', below('1.1'));

    await run(quote('EUR/USD', 1.09, T1));

    expect(store.get(id).status).toBe('triggered');
  });
});

describe('AlertEvaluator: estado entre evaluaciones', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it('guarda lastValue y lastEvaluatedAt en cada evaluación, aunque no dispare', async () => {
    const id = ctx.store.add('AAPL', above('200'));

    await ctx.run(quote('AAPL', 150, T1));
    await ctx.run(quote('AAPL', 160, minutes(1)));

    expect(ctx.store.get(id)).toMatchObject({ lastValue: 160, lastEvaluatedAt: minutes(1) });
  });
});
