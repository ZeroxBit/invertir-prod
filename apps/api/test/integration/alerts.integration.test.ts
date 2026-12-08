import {
  MAX_ALERTS,
  TRACKING_CHANNEL,
  WORKER_QUOTE_INTERVAL_KEY,
  quoteCacheKey,
  type AlertItem,
  type AlertPreview,
  type AlertsResponse,
  type Quote,
  type TrackingEvent,
} from '@invertir/shared';
import { rsi, sma } from '@invertir/indicators';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AAPL_1D, NOW, QUOTED_AT, QUOTES } from './seed';
import { listenToChannel, sleep, startTestApi, type TestApi } from './harness';

const priceAlert = (overrides: Record<string, unknown> = {}) => ({
  symbol: 'AAPL',
  condition: { kind: 'price', direction: 'above', threshold: '200' },
  ...overrides,
});

/** Hora de las cotizaciones que escribe el ayudante `quote` en Redis (dentro de la sesión del 1 de abril). */
const REDIS_QUOTED_AT = '2026-04-01T15:00:00.000Z';

/**
 * La regla del worker (`alert-evaluator`): descarta toda cotización cuyo `updatedAt` no sea
 * posterior a `lastEvaluatedAt`. Se repite aquí para comprobar que la alerta recién guardada no
 * deja fuera la cotización de la sesión siguiente.
 */
const workerAccepts = (lastEvaluatedAt: string | null, quotedAt: string): boolean =>
  lastEvaluatedAt === null || new Date(quotedAt).getTime() > new Date(lastEvaluatedAt).getTime();

/** Los cierres diarios de AAPL de la semilla, en orden. */
const AAPL_CLOSES = AAPL_1D.map((candle) => candle.close);

describe('Alertas (integración: API real + PostgreSQL + Redis)', () => {
  let api: TestApi;
  let tracking: Awaited<ReturnType<typeof listenToChannel<TrackingEvent>>>;

  const http = (method: 'get' | 'post' | 'patch' | 'delete', path = '') =>
    request(api.baseUrl)[method](`/api/v1/alerts${path}`);
  const preview = (body: object) => http('post', '/preview').send(body);
  const create = (body: object) => http('post').send(body);
  const patch = (id: number, body: object) => http('patch', `/${id}`).send(body);
  const created = async (body: object): Promise<AlertItem> =>
    (await create(body).expect(201)).body as AlertItem;
  const listAll = async (query = ''): Promise<AlertsResponse> =>
    (await http('get', query).expect(200)).body as AlertsResponse;

  /** Una cotización en Redis, que manda sobre la de la base de datos. */
  async function quote(symbol: string, price: number, overrides: Partial<Quote> = {}) {
    const value: Quote = {
      symbol,
      price,
      change: 0,
      changePercent: 0,
      volume: 1,
      previousClose: price,
      dayHigh: price,
      dayLow: price,
      // Dentro de la sesión del 1 de abril de Nueva York (11:00 hora local).
      updatedAt: REDIS_QUOTED_AT,
      ...overrides,
    };
    await api.redis.set(quoteCacheKey(symbol), JSON.stringify(value));
  }

  beforeAll(async () => {
    api = await startTestApi();
    tracking = await listenToChannel<TrackingEvent>(TRACKING_CHANNEL);
  });

  afterAll(async () => {
    await api.prisma.alert.deleteMany();
    tracking.stop();
    await api.stop();
  });

  beforeEach(async () => {
    await api.prisma.alert.deleteMany();
    await api.redis.flushdb();
    tracking.messages.length = 0;
  });

  describe('POST /alerts/preview', () => {
    it('precio con la cotización de la base de datos: valor, umbral, si se cumple y la hora', async () => {
      const response = await preview(priceAlert()).expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        value: QUOTES.AAPL.price,
        reference: 200,
        met: false,
        at: QUOTED_AT.toISOString(),
      });
      const met = await preview(
        priceAlert({ condition: { kind: 'price', direction: 'above', threshold: '190.5' } }),
      ).expect(200);
      // Por encima: >= (190,5 ya cumple 190,5).
      expect((met.body as AlertPreview).met).toBe(true);
      expect(await api.prisma.alert.count()).toBe(0);
    });

    it('cambio % del día, en puntos como el umbral, con signo', async () => {
      const above = await preview(
        priceAlert({ condition: { kind: 'change_percent', direction: 'above', threshold: '0.5' } }),
      ).expect(200);
      expect(above.body).toMatchObject({
        value: QUOTES.AAPL.changePercent,
        reference: 0.5,
        met: true,
      });
      const below = await preview(
        priceAlert({ condition: { kind: 'change_percent', direction: 'below', threshold: '-3' } }),
      ).expect(200);
      expect(below.body).toMatchObject({ reference: -3, met: false });
    });

    it('RSI y media móvil: usan las velas guardadas más la cotización como vela en curso', async () => {
      await quote('AAPL', 200);

      const rsiPreview = (
        await preview(
          priceAlert({ condition: { kind: 'rsi', direction: 'above', threshold: '60' } }),
        ).expect(200)
      ).body as AlertPreview;
      const expectedRsi = rsi([...AAPL_CLOSES, 200], 14).at(-1);
      expect(rsiPreview.value).toBeCloseTo(expectedRsi ?? Number.NaN, 8);
      expect(rsiPreview.reference).toBe(60);
      expect(rsiPreview.met).toBe((expectedRsi ?? 0) >= 60);
      expect(rsiPreview.at).toBe('2026-04-01T15:00:00.000Z');

      const smaPreview = (
        await preview(
          priceAlert({ condition: { kind: 'sma', direction: 'above', period: 20 } }),
        ).expect(200)
      ).body as AlertPreview;
      // Las ÚLTIMAS 20 sesiones (no las primeras): 19 cierres guardados y la cotización de hoy.
      const expectedSma = sma([...AAPL_CLOSES, 200], 20).at(-1);
      expect(smaPreview.value).toBe(200);
      expect(smaPreview.reference).toBeCloseTo(expectedSma ?? Number.NaN, 8);
      expect(smaPreview.met).toBe(200 > (expectedSma ?? Number.POSITIVE_INFINITY));
    });

    it('sin cotización o sin velas suficientes: valor nulo, y el umbral sigue ahí', async () => {
      // NODATA no tiene cotización.
      expect((await preview(priceAlert({ symbol: 'NODATA' })).expect(200)).body).toEqual({
        value: null,
        reference: 200,
        met: null,
        at: null,
      });
      // NVDA tiene cotización pero solo 5 velas: no hay RSI ni media de 50.
      const rsiBody = (
        await preview(
          priceAlert({
            symbol: 'NVDA',
            condition: { kind: 'rsi', direction: 'below', threshold: '30' },
          }),
        ).expect(200)
      ).body as AlertPreview;
      expect(rsiBody).toMatchObject({ value: null, reference: 30, met: null });
      expect(rsiBody.at).not.toBeNull();
      expect(
        (
          await preview(
            priceAlert({
              symbol: 'NVDA',
              condition: { kind: 'sma', direction: 'above', period: 50 },
            }),
          ).expect(200)
        ).body,
      ).toMatchObject({ value: null, reference: null, met: null });
    });

    it('instrumento inexistente, no apto o dado de baja; cuerpo inválido', async () => {
      await preview(priceAlert({ symbol: 'NOEXISTE' })).expect(404);
      await preview(priceAlert({ symbol: 'OLDA' })).expect(400);
      await api.prisma.instrument.update({ where: { symbol: 'DIA' }, data: { type: 'index' } });
      try {
        await preview(priceAlert({ symbol: 'DIA' })).expect(400);
      } finally {
        await api.prisma.instrument.update({ where: { symbol: 'DIA' }, data: { type: 'etf' } });
      }
      await preview({ symbol: 'AAPL' }).expect(400);
      await preview({ ...priceAlert(), extra: 1 }).expect(400);
    });
  });

  describe('POST /alerts', () => {
    it('crea una alerta de precio armada: 201, no-store y evento de seguimiento', async () => {
      const response = await create(priceAlert({ note: '  Objetivo  ' })).expect(201);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        id: expect.any(Number),
        instrument: expect.objectContaining({ symbol: 'AAPL', currency: 'USD' }),
        condition: { kind: 'price', direction: 'above', threshold: '200' },
        status: 'active',
        armed: true,
        note: 'Objetivo',
        // Se observó con la cotización guardada: queda anotado lo que se vio y la HORA DE ESA
        // COTIZACIÓN (no la del reloj, que es NOW).
        lastValue: QUOTES.AAPL.price,
        lastEvaluatedAt: QUOTED_AT.toISOString(),
        triggeredAt: null,
        triggeredValue: null,
        createdAt: expect.any(String),
      });
      const [event] = await tracking.waitFor(1);
      expect(event?.reason).toBe('alerts');
    });

    it('si la condición ya se cumple, queda EN ESPERA (armed false)', async () => {
      const item = await created(
        priceAlert({ condition: { kind: 'price', direction: 'below', threshold: '250' } }),
      );
      expect(item.armed).toBe(false);
      expect(item.status).toBe('active');
      expect(item.lastValue).toBe(QUOTES.AAPL.price);
    });

    it('cambio %: en espera hasta una sesión posterior a la de la cotización', async () => {
      const item = await created(
        priceAlert({ condition: { kind: 'change_percent', direction: 'above', threshold: '0.5' } }),
      );
      expect(item.armed).toBe(false);
      const stored = await api.prisma.alert.findUniqueOrThrow({ where: { id: item.id } });
      // La sesión de la cotización (lunes 9 de marzo en Nueva York).
      expect(stored.armedAfterSession?.toISOString().slice(0, 10)).toBe('2026-03-09');
    });

    it('sin cotización: armada y sin valor observado', async () => {
      const item = await created(priceAlert({ symbol: 'NODATA' }));
      expect(item).toMatchObject({ armed: true, lastValue: null, lastEvaluatedAt: null });
    });

    it('RSI y media móvil guardan el periodo, y la media sin umbral', async () => {
      const rsiAlert = await created(
        priceAlert({ condition: { kind: 'rsi', direction: 'below', threshold: '30' } }),
      );
      const smaAlert = await created(
        priceAlert({ condition: { kind: 'sma', direction: 'below', period: 200 } }),
      );
      expect(rsiAlert.condition).toEqual({ kind: 'rsi', direction: 'below', threshold: '30' });
      expect(smaAlert.condition).toEqual({ kind: 'sma', direction: 'below', period: 200 });
      const stored = await api.prisma.alert.findMany({ orderBy: { id: 'asc' } });
      expect(stored.map((row) => [row.kind, row.period, row.threshold?.toFixed() ?? null])).toEqual(
        [
          ['rsi', 14, '30'],
          ['sma', 200, null],
        ],
      );
      // Con solo 60 velas, la media de 200 no se puede observar: sin valor, pero se crea.
      expect(smaAlert.lastValue).toBeNull();
    });

    it('rechaza lo que no cuadra: 404, 400 y los límites de la BD', async () => {
      await create(priceAlert({ symbol: 'NOEXISTE' })).expect(404);
      await create(priceAlert({ symbol: 'OLDA' })).expect(400);
      await create(
        priceAlert({ condition: { kind: 'price', direction: 'above', threshold: '0' } }),
      ).expect(400);
      await create(
        priceAlert({ condition: { kind: 'rsi', direction: 'above', threshold: '100' } }),
      ).expect(400);
      await create(
        priceAlert({ condition: { kind: 'sma', direction: 'above', period: 30 } }),
      ).expect(400);
      await create(priceAlert({ note: 'x'.repeat(201) })).expect(400);
      expect(await api.prisma.alert.count()).toBe(0);
    });

    it('una alerta activa igual (aunque el umbral se escriba distinto): 409', async () => {
      await created(priceAlert());
      const response = await create(
        priceAlert({ condition: { kind: 'price', direction: 'above', threshold: '200.00' } }),
      ).expect(409);
      expect((response.body as { message: string }).message).toBe(
        'Ya tienes una alerta activa igual (misma condición) sobre este instrumento',
      );
      // Distinta dirección, umbral, instrumento o tipo: no es duplicada.
      await created(
        priceAlert({ condition: { kind: 'price', direction: 'below', threshold: '200' } }),
      );
      await created(
        priceAlert({ condition: { kind: 'price', direction: 'above', threshold: '201' } }),
      );
      await created(priceAlert({ symbol: 'MSFT' }));
      expect(await api.prisma.alert.count()).toBe(4);
    });

    it('una pausada igual no cuenta como duplicada', async () => {
      const first = await created(priceAlert());
      await patch(first.id, { status: 'paused' }).expect(200);
      await created(priceAlert());
    });

    it(`el máximo de ${MAX_ALERTS}: la siguiente da 409`, async () => {
      const aapl = await api.prisma.instrument.findUniqueOrThrow({ where: { symbol: 'AAPL' } });
      await api.prisma.alert.createMany({
        data: Array.from({ length: MAX_ALERTS }, (_unused, i) => ({
          instrumentId: aapl.id,
          kind: 'price' as const,
          direction: 'above' as const,
          threshold: 300 + i,
        })),
      });
      const response = await create(priceAlert()).expect(409);
      expect((response.body as { message: string }).message).toBe(
        `Has alcanzado el máximo de ${MAX_ALERTS} alertas: borra alguna para crear otra`,
      );
      expect(await api.prisma.alert.count()).toBe(MAX_ALERTS);
    });

    it('creaciones simultáneas con una sola plaza: solo una; y las iguales, solo una', async () => {
      const aapl = await api.prisma.instrument.findUniqueOrThrow({ where: { symbol: 'AAPL' } });
      await api.prisma.alert.createMany({
        data: Array.from({ length: MAX_ALERTS - 1 }, (_unused, i) => ({
          instrumentId: aapl.id,
          kind: 'price' as const,
          direction: 'above' as const,
          threshold: 300 + i,
        })),
      });
      const responses = await Promise.all(
        [210, 220, 230, 240, 250].map((threshold) =>
          create(
            priceAlert({
              condition: { kind: 'price', direction: 'above', threshold: String(threshold) },
            }),
          ),
        ),
      );
      expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(await api.prisma.alert.count()).toBe(MAX_ALERTS);

      await api.prisma.alert.deleteMany();
      const same = await Promise.all(Array.from({ length: 5 }, () => create(priceAlert())));
      expect(same.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    });
  });

  describe('GET /alerts', () => {
    it('vacío, con el máximo, el intervalo del worker y el tipo de datos', async () => {
      await api.redis.set(WORKER_QUOTE_INTERVAL_KEY, '45');
      const response = await http('get').expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        items: [],
        max: MAX_ALERTS,
        quoteIntervalSeconds: 45,
        marketDataKind: null,
      });
    });

    it('orden: disparadas (la más reciente primero), activas y pausadas; y filtra por símbolo', async () => {
      const aapl = await api.prisma.instrument.findUniqueOrThrow({ where: { symbol: 'AAPL' } });
      const msft = await api.prisma.instrument.findUniqueOrThrow({ where: { symbol: 'MSFT' } });
      const base = { kind: 'price' as const, direction: 'above' as const };
      const rows = [
        { instrumentId: aapl.id, threshold: 1, status: 'paused' as const },
        { instrumentId: aapl.id, threshold: 2, status: 'active' as const },
        {
          instrumentId: msft.id,
          threshold: 3,
          status: 'triggered' as const,
          triggeredAt: new Date('2026-03-01T10:00:00Z'),
          triggeredValue: 3.5,
        },
        {
          instrumentId: aapl.id,
          threshold: 4,
          status: 'triggered' as const,
          triggeredAt: new Date('2026-03-02T10:00:00Z'),
          triggeredValue: 4.5,
        },
        { instrumentId: aapl.id, threshold: 5, status: 'active' as const },
      ];
      for (const row of rows) await api.prisma.alert.create({ data: { ...base, ...row } });

      const all = (await listAll()).items.map((item) => [item.status, item.condition]);
      expect(all.map(([status]) => status)).toEqual([
        'triggered',
        'triggered',
        'active',
        'active',
        'paused',
      ]);
      const thresholds = (await listAll()).items.map((item) =>
        item.condition.kind === 'sma' ? 0 : Number(item.condition.threshold),
      );
      // Disparadas: la del 2 de marzo (4) antes que la del 1 (3); activas: la más reciente primero.
      expect(thresholds).toEqual([4, 3, 5, 2, 1]);

      const onlyMsft = await listAll('?symbol=MSFT');
      expect(onlyMsft.items).toHaveLength(1);
      expect(onlyMsft.items[0]?.triggeredValue).toBe(3.5);
      expect(onlyMsft.items[0]?.triggeredAt).toBe('2026-03-01T10:00:00.000Z');
      await http('get', '?symbol=a%24b').expect(400);
    });
  });

  describe('PATCH /alerts/:id', () => {
    it('pausar y reactivar: reactivar limpia el disparo y reevalúa desde cero', async () => {
      const item = await created(priceAlert());
      expect(item.armed).toBe(true);

      const paused = (await patch(item.id, { status: 'paused' }).expect(200)).body as AlertItem;
      expect(paused.status).toBe('paused');
      // Ahora la condición ya se cumple: al reactivar queda en espera.
      await quote('AAPL', 250);
      const reactivated = (await patch(item.id, { status: 'active' }).expect(200))
        .body as AlertItem;
      expect(reactivated).toMatchObject({
        status: 'active',
        armed: false,
        lastValue: 250,
        lastEvaluatedAt: REDIS_QUOTED_AT,
        triggeredAt: null,
        triggeredValue: null,
      });
    });

    it('una disparada: reactivarla limpia triggeredAt y triggeredValue', async () => {
      const item = await created(priceAlert());
      await api.prisma.alert.update({
        where: { id: item.id },
        data: {
          status: 'triggered',
          triggeredAt: new Date('2026-03-30T10:00:00Z'),
          triggeredValue: 201.5,
          armed: true,
        },
      });
      const response = (await patch(item.id, { status: 'active' }).expect(200)).body as AlertItem;
      expect(response).toMatchObject({
        status: 'active',
        armed: true,
        triggeredAt: null,
        triggeredValue: null,
      });
    });

    it('cambiar la condición de una disparada la reactiva; solo la nota, no', async () => {
      const item = await created(priceAlert());
      const trigger = () =>
        api.prisma.alert.update({
          where: { id: item.id },
          data: {
            status: 'triggered',
            triggeredAt: new Date('2026-03-30T10:00:00Z'),
            triggeredValue: 201.5,
          },
        });
      await trigger();
      const noted = (await patch(item.id, { note: 'sigue disparada' }).expect(200))
        .body as AlertItem;
      expect(noted).toMatchObject({
        status: 'triggered',
        note: 'sigue disparada',
        triggeredValue: 201.5,
      });

      const changed = (
        await patch(item.id, {
          condition: { kind: 'price', direction: 'above', threshold: '300' },
        }).expect(200)
      ).body as AlertItem;
      expect(changed).toMatchObject({
        status: 'active',
        armed: true,
        condition: { kind: 'price', direction: 'above', threshold: '300' },
        triggeredAt: null,
        triggeredValue: null,
      });
    });

    it('cambiar la condición de una activa la reevalúa; la de una pausada sigue pausada', async () => {
      const item = await created(priceAlert());
      const met = (
        await patch(item.id, {
          condition: { kind: 'price', direction: 'below', threshold: '500' },
        }).expect(200)
      ).body as AlertItem;
      expect(met).toMatchObject({
        status: 'active',
        armed: false,
        lastValue: QUOTES.AAPL.price,
        lastEvaluatedAt: QUOTED_AT.toISOString(),
      });

      await patch(item.id, { status: 'paused' }).expect(200);
      const stillPaused = (
        await patch(item.id, {
          condition: { kind: 'price', direction: 'above', threshold: '210' },
        }).expect(200)
      ).body as AlertItem;
      expect(stillPaused).toMatchObject({ status: 'paused', armed: true, lastValue: null });
    });

    it('la nota: se recorta, y null la borra', async () => {
      const item = await created(priceAlert({ note: 'antes' }));
      expect(
        ((await patch(item.id, { note: '  después ' }).expect(200)).body as AlertItem).note,
      ).toBe('después');
      expect(
        ((await patch(item.id, { note: null }).expect(200)).body as AlertItem).note,
      ).toBeNull();
    });

    it('reactivar o cambiar a una condición que ya tiene otra activa: 409 y nada cambia', async () => {
      const first = await created(priceAlert());
      const second = await created(
        priceAlert({ condition: { kind: 'price', direction: 'above', threshold: '210' } }),
      );
      await patch(second.id, { status: 'paused' }).expect(200);

      await patch(second.id, {
        condition: { kind: 'price', direction: 'above', threshold: '200' },
      }).expect(200); // pausada: no hay duplicado entre activas
      await patch(second.id, { status: 'active' }).expect(409);
      expect((await api.prisma.alert.findUniqueOrThrow({ where: { id: second.id } })).status).toBe(
        'paused',
      );
      // La propia alerta no cuenta como duplicada de sí misma.
      await patch(first.id, {
        condition: { kind: 'price', direction: 'above', threshold: '200' },
      }).expect(200);
    });

    it('errores: 404, id inválido, cuerpo vacío o con campos de más, status triggered', async () => {
      await patch(999_999, { status: 'paused' }).expect(404);
      await http('patch', '/abc').send({ status: 'paused' }).expect(400);
      const item = await created(priceAlert());
      await patch(item.id, {}).expect(400);
      await patch(item.id, { status: 'triggered' }).expect(400);
      await patch(item.id, { symbol: 'MSFT' }).expect(400);
      await patch(item.id, { condition: { kind: 'price', direction: 'above' } }).expect(400);
    });

    it('cada cambio publica un evento de seguimiento; los rechazados, no', async () => {
      const item = await created(priceAlert());
      await patch(item.id, { status: 'paused' }).expect(200);
      await patch(999_999, { status: 'paused' }).expect(404);
      await tracking.waitFor(2);
      await sleep(200);
      expect(tracking.messages).toHaveLength(2);
    });
  });

  describe('lastEvaluatedAt: la hora de la cotización observada, no la del reloj', () => {
    // El reloj de la API está fijo en NOW (1 de abril, 12:00 UTC). El worker descarta toda
    // cotización con updatedAt <= lastEvaluatedAt, así que si se guardara la hora del reloj se
    // perdería cualquier cotización posterior a la observada pero anterior a NOW.
    const SESSION_AFTER_QUOTED_AT = '2026-03-10T14:30:00.000Z';

    it('el escenario es el que importa: el reloj va por delante de las cotizaciones siguientes', () => {
      expect(new Date(SESSION_AFTER_QUOTED_AT).getTime()).toBeGreaterThan(QUOTED_AT.getTime());
      expect(new Date(SESSION_AFTER_QUOTED_AT).getTime()).toBeLessThan(NOW.getTime());
    });

    it('crear: guarda la hora de la cotización de la base de datos, junto con su valor, y se persiste', async () => {
      const item = await created(priceAlert());

      expect(item.lastValue).toBe(QUOTES.AAPL.price);
      expect(item.lastEvaluatedAt).toBe(QUOTED_AT.toISOString());
      expect(item.lastEvaluatedAt).not.toBe(NOW.toISOString());
      const stored = await api.prisma.alert.findUniqueOrThrow({ where: { id: item.id } });
      expect(stored.lastEvaluatedAt?.toISOString()).toBe(QUOTED_AT.toISOString());
      expect(workerAccepts(item.lastEvaluatedAt, SESSION_AFTER_QUOTED_AT)).toBe(true);
      // La misma hora que enseña la vista previa en `at`.
      const shown = (await preview(priceAlert()).expect(200)).body as AlertPreview;
      expect(item.lastEvaluatedAt).toBe(shown.at);
    });

    it('crear con la cotización de Redis: la hora de esa cotización', async () => {
      await quote('AAPL', 195);

      const item = await created(priceAlert());

      expect(item).toMatchObject({ lastValue: 195, lastEvaluatedAt: REDIS_QUOTED_AT });
    });

    it('reactivar: la hora de la cotización de ese momento, no la del reloj', async () => {
      const item = await created(priceAlert());
      await patch(item.id, { status: 'paused' }).expect(200);
      await quote('AAPL', 150, { updatedAt: '2026-03-31T21:00:00.000Z' });

      const reactivated = (await patch(item.id, { status: 'active' }).expect(200))
        .body as AlertItem;

      expect(reactivated).toMatchObject({
        lastValue: 150,
        lastEvaluatedAt: '2026-03-31T21:00:00.000Z',
      });
      const stored = await api.prisma.alert.findUniqueOrThrow({ where: { id: item.id } });
      expect(stored.lastEvaluatedAt?.toISOString()).toBe('2026-03-31T21:00:00.000Z');
      expect(workerAccepts(reactivated.lastEvaluatedAt, '2026-04-01T09:00:00.000Z')).toBe(true);
    });

    it('reactivar una disparada: también la hora de la cotización', async () => {
      const item = await created(priceAlert());
      await api.prisma.alert.update({
        where: { id: item.id },
        data: {
          status: 'triggered',
          triggeredAt: new Date('2026-03-30T10:00:00Z'),
          triggeredValue: 201.5,
          lastEvaluatedAt: new Date('2026-03-30T10:00:00Z'),
        },
      });

      const reactivated = (await patch(item.id, { status: 'active' }).expect(200))
        .body as AlertItem;

      expect(reactivated.lastEvaluatedAt).toBe(QUOTED_AT.toISOString());
      expect(reactivated.lastValue).toBe(QUOTES.AAPL.price);
    });

    it('cambiar la condición (activa y disparada): la hora de la cotización observada con la condición nueva', async () => {
      const item = await created(priceAlert());
      await quote('AAPL', 180, { updatedAt: '2026-03-31T21:00:00.000Z' });

      const changed = (
        await patch(item.id, {
          condition: { kind: 'price', direction: 'above', threshold: '300' },
        }).expect(200)
      ).body as AlertItem;
      expect(changed).toMatchObject({
        lastValue: 180,
        lastEvaluatedAt: '2026-03-31T21:00:00.000Z',
      });

      await api.prisma.alert.update({
        where: { id: item.id },
        data: { status: 'triggered', triggeredAt: new Date('2026-03-30T10:00:00Z') },
      });
      await quote('AAPL', 185, { updatedAt: '2026-04-01T10:00:00.000Z' });
      const again = (
        await patch(item.id, {
          condition: { kind: 'price', direction: 'above', threshold: '400' },
        }).expect(200)
      ).body as AlertItem;
      expect(again).toMatchObject({
        status: 'active',
        lastValue: 185,
        lastEvaluatedAt: '2026-04-01T10:00:00.000Z',
      });
      const stored = await api.prisma.alert.findUniqueOrThrow({ where: { id: item.id } });
      expect(stored.lastEvaluatedAt?.toISOString()).toBe('2026-04-01T10:00:00.000Z');
    });

    it('con cotización pero sin velas suficientes para la condición: ni valor ni hora', async () => {
      await quote('AAPL', 195);

      const item = await created(
        priceAlert({ condition: { kind: 'sma', direction: 'below', period: 200 } }),
      );

      expect(item).toMatchObject({ lastValue: null, lastEvaluatedAt: null });
    });

    it('caso real de CSPX.L: creada de madrugada, no se pierde la cotización de la sesión siguiente', async () => {
      // La cotización observada es la sesión del 31 de marzo de Londres: Alpha Vantage pone su
      // updatedAt a las 00:00 UTC de la sesión. La alerta se crea el 1 de abril a las 12:00 UTC
      // (reloj de la API), cuando ya existe la cotización de la sesión del 1 (00:00 UTC), que es
      // ANTERIOR a la hora de creación: con la hora del reloj se habría ignorado.
      const observedSession = '2026-03-31T00:00:00.000Z';
      const nextSession = '2026-04-01T00:00:00.000Z';
      await quote('CSPX.L', 605.25, { updatedAt: observedSession });

      const item = await created(
        priceAlert({
          symbol: 'CSPX.L',
          condition: { kind: 'price', direction: 'above', threshold: '700' },
        }),
      );

      expect(item).toMatchObject({
        armed: true,
        lastValue: 605.25,
        lastEvaluatedAt: observedSession,
      });
      expect(new Date(nextSession).getTime()).toBeLessThan(NOW.getTime());
      expect(new Date(item.lastEvaluatedAt ?? '').getTime()).toBeLessThan(
        new Date(nextSession).getTime(),
      );
      expect(workerAccepts(item.lastEvaluatedAt, nextSession)).toBe(true);
      const stored = await api.prisma.alert.findUniqueOrThrow({ where: { id: item.id } });
      expect(stored.lastEvaluatedAt?.toISOString()).toBe(observedSession);
      // La cotización observada es la que ve la vista previa.
      const shown = (
        await preview(
          priceAlert({
            symbol: 'CSPX.L',
            condition: { kind: 'price', direction: 'above', threshold: '700' },
          }),
        ).expect(200)
      ).body as AlertPreview;
      expect(shown.at).toBe(item.lastEvaluatedAt);
    });
  });

  describe('DELETE /alerts/:id', () => {
    it('204, y sus avisos se conservan sin alerta', async () => {
      const item = await created(priceAlert());
      const aapl = await api.prisma.instrument.findUniqueOrThrow({ where: { symbol: 'AAPL' } });
      const notification = await api.prisma.notification.create({
        data: { alertId: item.id, instrumentId: aapl.id, data: { symbol: 'AAPL' } },
      });

      const response = await http('delete', `/${item.id}`).expect(204);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.text).toBe('');
      expect(await api.prisma.alert.count()).toBe(0);
      const kept = await api.prisma.notification.findUniqueOrThrow({
        where: { id: notification.id },
      });
      expect(kept.alertId).toBeNull();
      await tracking.waitFor(2);
    });

    it('una que no existe: 404; un id inválido: 400', async () => {
      await http('delete', '/999999').expect(404);
      await http('delete', '/0').expect(400);
      await http('delete', '/1.5').expect(400);
    });
  });
});
