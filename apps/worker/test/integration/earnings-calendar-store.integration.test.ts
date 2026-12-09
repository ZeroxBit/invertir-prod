import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaEarningsCalendarStore } from '../../src/earnings-calendar/earnings-calendar.store';
import { MSG_NO_KEY, MSG_NO_PLAN } from '../../src/earnings-calendar/messages';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { CALENDAR_NOW, event, eventsOnDay } from '../helpers/earnings-calendar';
import { createPrisma, createRedis, resetDatabase, resetRedis } from './helpers';

/**
 * El almacén del calendario contra PostgreSQL de verdad (BD `invertir_test_worker`): el SQL, los
 * CHECK, la sustitución por rango, las fechas de calendario y el estado. Sin red.
 */
let prisma: PrismaService;
let redis: Redis;
let store: PrismaEarningsCalendarStore;

const MINUTE = 60_000;
const ago = (ms: number) => new Date(CALENDAR_NOW.getTime() - ms);

async function rows<T>(sql: string, ...params: unknown[]): Promise<T[]> {
  return prisma.$queryRawUnsafe<T[]>(sql, ...params);
}

const count = async (where = 'true'): Promise<number> =>
  (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM earnings_calendar WHERE ${where}`))[0]!
    .n;

/** `símbolo@día` de todas las filas, ordenadas. */
const stored = async (): Promise<string[]> =>
  (
    await rows<{ symbol: string; day: string }>(
      `SELECT symbol, report_date::text AS day FROM earnings_calendar ORDER BY report_date, symbol`,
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
      updated_at: Date;
    }>(
      `SELECT status::text, message, fetched_at, covered_from::text, covered_to::text, updated_at
       FROM earnings_calendar_sync WHERE id = 1`,
    )
  )[0];

beforeAll(async () => {
  prisma = createPrisma();
  redis = createRedis();
  store = new PrismaEarningsCalendarStore(prisma);
});

afterAll(async () => {
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(prisma);
});

describe('PrismaEarningsCalendarStore: sustituir un trozo', () => {
  const RANGE = { from: '2026-12-02', to: '2026-12-15' };

  it('inserta los eventos con todos sus campos', async () => {
    const result = await store.replaceRange({
      range: RANGE,
      events: [
        event('AAPL', '2026-12-09', {
          hour: 'bmo',
          fiscalYear: 2027,
          fiscalQuarter: 1,
          epsEstimate: 1.5,
          epsActual: 1.62,
          revenueEstimate: 9.5e10,
          revenueActual: 9.7e10,
        }),
      ],
    });

    expect(result).toEqual({ inserted: 1, rejected: 0 });
    const [row] = await rows<Record<string, unknown>>(
      `SELECT symbol, report_date::text AS report_date, hour::text AS hour, fiscal_year,
              fiscal_quarter, eps_estimate, eps_actual, revenue_estimate, revenue_actual
       FROM earnings_calendar`,
    );
    expect(row).toEqual({
      symbol: 'AAPL',
      report_date: '2026-12-09',
      hour: 'bmo',
      fiscal_year: 2027,
      fiscal_quarter: 1,
      eps_estimate: 1.5,
      eps_actual: 1.62,
      revenue_estimate: 9.5e10,
      revenue_actual: 9.7e10,
    });
  });

  it('los campos opcionales nulos y todas las horas (bmo, dmh, amc, ninguna) se guardan bien', async () => {
    await store.replaceRange({
      range: RANGE,
      events: [
        event('A', '2026-12-09', { hour: 'bmo' }),
        event('B', '2026-12-09', { hour: 'dmh' }),
        event('C', '2026-12-09', { hour: 'amc' }),
        event('D', '2026-12-09', {
          hour: null,
          fiscalYear: null,
          fiscalQuarter: null,
          epsEstimate: null,
          epsActual: null,
          revenueEstimate: null,
          revenueActual: null,
        }),
      ],
    });

    const saved = await rows<{ symbol: string; hour: string | null; fiscal_year: number | null }>(
      `SELECT symbol, hour::text AS hour, fiscal_year FROM earnings_calendar ORDER BY symbol`,
    );
    expect(saved).toEqual([
      { symbol: 'A', hour: 'bmo', fiscal_year: 2026 },
      { symbol: 'B', hour: 'dmh', fiscal_year: 2026 },
      { symbol: 'C', hour: 'amc', fiscal_year: 2026 },
      { symbol: 'D', hour: null, fiscal_year: null },
    ]);
  });

  it('una empresa que cambia de fecha dentro del trozo no deja la fila vieja', async () => {
    await store.replaceRange({ range: RANGE, events: [event('AAPL', '2026-12-05')] });

    await store.replaceRange({ range: RANGE, events: [event('AAPL', '2026-12-12')] });

    expect(await stored()).toEqual(['AAPL@2026-12-12']);
  });

  it('las fechas fuera del trozo no se tocan (ni con el borde pegado)', async () => {
    await store.replaceRange({
      range: { from: '2026-11-01', to: '2026-12-31' },
      events: [
        event('BEFORE', '2026-12-01'),
        event('EDGE1', '2026-12-02'),
        event('EDGE2', '2026-12-15'),
        event('AFTER', '2026-12-16'),
      ],
    });

    await store.replaceRange({ range: RANGE, events: [event('NEW', '2026-12-08')] });

    expect(await stored()).toEqual(['BEFORE@2026-12-01', 'NEW@2026-12-08', 'AFTER@2026-12-16']);
  });

  it('las mismas empresas con otra fecha de otro trozo no se pisan: la clave es (símbolo, día)', async () => {
    await store.replaceRange({
      range: { from: '2026-12-16', to: '2026-12-29' },
      events: [event('AAPL', '2026-12-20')],
    });

    await store.replaceRange({ range: RANGE, events: [event('AAPL', '2026-12-09')] });

    expect(await stored()).toEqual(['AAPL@2026-12-09', 'AAPL@2026-12-20']);
  });

  it('una lista vacía borra el rango (quien llama decide antes si un vacío es creíble)', async () => {
    await store.replaceRange({
      range: { from: '2026-12-01', to: '2026-12-31' },
      events: [event('IN', '2026-12-09'), event('OUT', '2026-12-20')],
    });

    const result = await store.replaceRange({ range: RANGE, events: [] });

    expect(result).toEqual({ inserted: 0, rejected: 0 });
    expect(await stored()).toEqual(['OUT@2026-12-20']);
  });

  it('todo en una transacción: si la inserción falla, no se pierde lo que había', async () => {
    await store.replaceRange({ range: RANGE, events: [event('KEEP', '2026-12-09')] });
    // Una fecha que no existe hace fallar el `::date` DESPUÉS del borrado.
    await expect(
      store.replaceRange({ range: RANGE, events: [event('BAD', '2026-02-30')] }),
    ).rejects.toThrow();

    expect(await stored()).toEqual(['KEEP@2026-12-09']);
  });

  it('guarda por lotes (más de 500 filas, también más de 1,000) en una transacción', async () => {
    const result = await store.replaceRange({
      range: RANGE,
      events: [...eventsOnDay('2026-12-09', 1300, 'A'), ...eventsOnDay('2026-12-10', 200, 'B')],
    });

    expect(result).toEqual({ inserted: 1500, rejected: 0 });
    expect(await count()).toBe(1500);
  });

  it('una fila que la BD rechazaría no deshace el trozo: se guardan las demás y se cuenta la descartada', async () => {
    const result = await store.replaceRange({
      range: RANGE,
      events: [
        event('GOOD', '2026-12-09'),
        event('lower', '2026-12-09'),
        event('A..B', '2026-12-09'),
        event('QUARTER', '2026-12-09', { fiscalQuarter: 5 }),
        event('YEAR', '2026-12-09', { fiscalYear: 1980 }),
        event('REVENUE', '2026-12-09', { revenueEstimate: -1 }),
        event('OK2', '2026-12-10', { epsActual: -0.45 }),
      ],
    });

    expect(await stored()).toEqual(['GOOD@2026-12-09', 'OK2@2026-12-10']);
    expect(result).toEqual({ inserted: 2, rejected: 5 });
  });

  it('un NaN o un infinito (que JSON convierte en null al viajar) no rompen el trozo: se guardan como nulo', async () => {
    const result = await store.replaceRange({
      range: RANGE,
      events: [
        event('NAN', '2026-12-09', { epsActual: Number.NaN }),
        event('INF', '2026-12-09', { revenueActual: Number.POSITIVE_INFINITY }),
      ],
    });

    expect(result).toEqual({ inserted: 2, rejected: 0 });
    expect(
      await rows(
        `SELECT symbol, eps_actual, revenue_actual FROM earnings_calendar ORDER BY symbol`,
      ),
    ).toEqual([
      { symbol: 'INF', eps_actual: null, revenue_actual: null },
      { symbol: 'NAN', eps_actual: null, revenue_actual: null },
    ]);
  });

  it('un (símbolo, día) repetido en el mismo lote no rompe: queda uno', async () => {
    const result = await store.replaceRange({
      range: RANGE,
      events: [event('AAPL', '2026-12-09'), event('AAPL', '2026-12-09', { epsEstimate: 9 })],
    });

    expect(result.inserted).toBe(1);
    expect(await count()).toBe(1);
  });

  it('las fechas son días de calendario: se guardan y se leen sin desplazarse por la zona horaria', async () => {
    await store.replaceRange({
      range: { from: '2026-03-01', to: '2026-03-31' },
      events: [event('DST', '2026-03-08'), event('NY', '2026-03-09')],
    });

    expect(await stored()).toEqual(['DST@2026-03-08', 'NY@2026-03-09']);
    expect(await store.countInRange({ from: '2026-03-08', to: '2026-03-08' })).toBe(1);
  });
});

describe('PrismaEarningsCalendarStore: contar y borrar', () => {
  it('countInRange cuenta las filas con fecha dentro del rango, extremos incluidos', async () => {
    await store.replaceRange({
      range: { from: '2026-12-01', to: '2026-12-31' },
      events: [
        event('A', '2026-12-01'),
        event('B', '2026-12-10'),
        event('C', '2026-12-10'),
        event('D', '2026-12-31'),
      ],
    });

    expect(await store.countInRange({ from: '2026-12-01', to: '2026-12-10' })).toBe(3);
    expect(await store.countInRange({ from: '2026-12-11', to: '2026-12-30' })).toBe(0);
    expect(await store.countInRange({ from: '2026-12-31', to: '2026-12-31' })).toBe(1);
  });

  it('deleteBefore borra lo anterior al día (el propio día se conserva) y devuelve cuántas', async () => {
    await store.replaceRange({
      range: { from: '2026-08-01', to: '2026-12-31' },
      events: [
        event('OLD1', '2026-08-01'),
        event('OLD2', '2026-09-09'),
        event('EDGE', '2026-09-10'),
        event('NEW', '2026-12-09'),
      ],
    });

    expect(await store.deleteBefore('2026-09-10')).toBe(2);
    expect(await stored()).toEqual(['EDGE@2026-09-10', 'NEW@2026-12-09']);
    expect(await store.deleteBefore('2026-09-10')).toBe(0);
  });
});

describe('PrismaEarningsCalendarStore: estado', () => {
  const WINDOW = { from: '2026-11-18', to: '2027-03-10' };
  const FLOOR = '2026-09-10';

  it('getSync es undefined sin fila y lee las fechas como texto', async () => {
    expect(await store.getSync()).toBeUndefined();
    await store.finishOk({ now: CALENDAR_NOW, window: WINDOW, retentionFloor: FLOOR });

    expect(await store.getSync()).toEqual({
      status: 'ready',
      message: null,
      fetchedAt: CALENDAR_NOW,
      coveredFrom: '2026-11-18',
      coveredTo: '2027-03-10',
      updatedAt: CALENDAR_NOW,
    });
  });

  it('markLoading crea la fila si falta; y pasa a loading si estaba en error', async () => {
    await store.markLoading(CALENDAR_NOW);
    expect(await syncRow()).toMatchObject({ status: 'loading', message: null, fetched_at: null });

    await store.closeFailed({ status: 'error', message: 'x', now: CALENDAR_NOW });
    await store.markLoading(CALENDAR_NOW);
    expect(await syncRow()).toMatchObject({ status: 'loading', message: null });
  });

  it('markLoading deja una fila ready tal cual (la web no parpadea)', async () => {
    await store.finishOk({ now: ago(30 * MINUTE), window: WINDOW, retentionFloor: FLOOR });

    await store.markLoading(CALENDAR_NOW);

    expect(await syncRow()).toMatchObject({
      status: 'ready',
      fetched_at: ago(30 * MINUTE),
      updated_at: ago(30 * MINUTE),
    });
  });

  describe('finishOk: rango cubierto', () => {
    it('la primera vez cubre la ventana entera', async () => {
      await store.finishOk({ now: CALENDAR_NOW, window: WINDOW, retentionFloor: FLOOR });

      expect(await syncRow()).toMatchObject({
        status: 'ready',
        message: null,
        covered_from: '2026-11-18',
        covered_to: '2027-03-10',
      });
    });

    it('covered_from es el menor entre el anterior y el inicio de la ventana; covered_to, el fin de la ventana', async () => {
      await store.finishOk({
        now: ago(120 * MINUTE),
        window: { from: '2026-11-10', to: '2027-03-02' },
        retentionFloor: FLOOR,
      });

      await store.finishOk({ now: CALENDAR_NOW, window: WINDOW, retentionFloor: FLOOR });

      expect(await syncRow()).toMatchObject({
        covered_from: '2026-11-10',
        covered_to: '2027-03-10',
        fetched_at: CALENDAR_NOW,
      });
    });

    it('si el anterior es posterior al inicio de la ventana, gana el inicio de la ventana', async () => {
      await store.finishOk({
        now: ago(120 * MINUTE),
        window: { from: '2026-12-01', to: '2027-03-02' },
        retentionFloor: FLOOR,
      });

      await store.finishOk({ now: CALENDAR_NOW, window: WINDOW, retentionFloor: FLOOR });

      expect((await syncRow())?.covered_from).toBe('2026-11-18');
    });

    it('covered_from nunca es anterior al límite de retención', async () => {
      await prisma.$executeRawUnsafe(
        `INSERT INTO earnings_calendar_sync (id, status, covered_from, covered_to)
         VALUES (1, 'ready', '2026-07-01', '2027-03-01')`,
      );

      await store.finishOk({ now: CALENDAR_NOW, window: WINDOW, retentionFloor: FLOOR });

      expect((await syncRow())?.covered_from).toBe('2026-09-10');
    });

    it('respeta el CHECK covered_from <= covered_to', async () => {
      await store.finishOk({ now: CALENDAR_NOW, window: WINDOW, retentionFloor: FLOOR });
      const row = (await syncRow())!;

      expect(row.covered_from! <= row.covered_to!).toBe(true);
    });
  });

  describe('fallos', () => {
    it('closeFailed conserva fetched_at y covered_*', async () => {
      await store.finishOk({ now: ago(90 * MINUTE), window: WINDOW, retentionFloor: FLOOR });

      await store.closeFailed({ status: 'error', message: 'fallo', now: CALENDAR_NOW });

      expect(await syncRow()).toMatchObject({
        status: 'error',
        message: 'fallo',
        fetched_at: ago(90 * MINUTE),
        covered_from: '2026-11-18',
        covered_to: '2027-03-10',
        updated_at: CALENDAR_NOW,
      });
    });

    it('closeFailed crea la fila si no existía', async () => {
      await store.closeFailed({ status: 'unavailable', message: MSG_NO_PLAN, now: CALENDAR_NOW });

      expect(await syncRow()).toMatchObject({
        status: 'unavailable',
        message: MSG_NO_PLAN,
        fetched_at: null,
        covered_from: null,
      });
    });

    it('un ready posterior limpia el mensaje de un error anterior', async () => {
      await store.closeFailed({ status: 'error', message: 'fallo', now: ago(MINUTE) });

      await store.finishOk({ now: CALENDAR_NOW, window: WINDOW, retentionFloor: FLOOR });

      expect(await syncRow()).toMatchObject({ status: 'ready', message: null });
    });
  });

  describe('sin clave de Finnhub', () => {
    it('markUnavailable crea la fila unavailable con el mensaje', async () => {
      await store.markUnavailable(MSG_NO_KEY, CALENDAR_NOW);

      expect(await syncRow()).toMatchObject({ status: 'unavailable', message: MSG_NO_KEY });
    });

    it('repetido no reescribe lo que ya está así (updated_at no se mueve)', async () => {
      await store.markUnavailable(MSG_NO_KEY, ago(10 * MINUTE));

      await store.markUnavailable(MSG_NO_KEY, CALENDAR_NOW);

      expect((await syncRow())?.updated_at).toEqual(ago(10 * MINUTE));
    });

    it('conserva fetched_at y covered_* de una descarga anterior', async () => {
      await store.finishOk({ now: ago(90 * MINUTE), window: WINDOW, retentionFloor: FLOOR });

      await store.markUnavailable(MSG_NO_KEY, CALENDAR_NOW);

      expect(await syncRow()).toMatchObject({
        status: 'unavailable',
        fetched_at: ago(90 * MINUTE),
        covered_from: '2026-11-18',
      });
    });

    it('restoreUnavailable devuelve a pendiente SOLO lo que dice exactamente el mensaje de la clave', async () => {
      await store.markUnavailable(MSG_NO_KEY, ago(MINUTE));
      expect(await store.restoreUnavailable(MSG_NO_KEY, CALENDAR_NOW)).toBe(1);
      expect(await syncRow()).toMatchObject({ status: 'pending', message: null });

      await store.closeFailed({ status: 'unavailable', message: MSG_NO_PLAN, now: ago(MINUTE) });
      expect(await store.restoreUnavailable(MSG_NO_KEY, CALENDAR_NOW)).toBe(0);
      expect(await syncRow()).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });

      await store.closeFailed({ status: 'error', message: MSG_NO_KEY, now: ago(MINUTE) });
      expect(await store.restoreUnavailable(MSG_NO_KEY, CALENDAR_NOW)).toBe(0);
      expect((await syncRow())?.status).toBe('error');
    });

    it('restoreUnavailable sin fila devuelve 0', async () => {
      expect(await store.restoreUnavailable(MSG_NO_KEY, CALENDAR_NOW)).toBe(0);
    });
  });

  it('la fila de estado es única (CHECK id = 1)', async () => {
    await store.markLoading(CALENDAR_NOW);

    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO earnings_calendar_sync (id, status) VALUES (2, 'ready')`,
      ),
    ).rejects.toThrow();
    expect(
      (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM earnings_calendar_sync`))[0]?.n,
    ).toBe(1);
  });
});
