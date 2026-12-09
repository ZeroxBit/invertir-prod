import type { ScreenerResponse } from '@invertir/shared';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { TtlCache } from '../../src/common/ttl-cache';
import { ScreenerService } from '../../src/screener/screener.service';
import { startTestApi, type TestApi } from './harness';
import { QUOTED_AT } from './seed';

/**
 * Rendimiento del filtro con un universo como el de uso real: 300 valores (240 acciones y 60 ETF),
 * cada uno con 300 velas diarias; 100 acciones con estados financieros (todo el histórico de AAPL de
 * la semilla, de los que se leen 3 años y 8 trimestres) y con las velas de 1 minuto de una sesión por
 * encima de la última vela diaria (la vela provisional). Va aparte para no mezclar esos datos con los
 * de las demás pruebas del filtro.
 */
const STOCKS = 240;
const ETFS = 60;
const CANDLES = 300;
const WITH_STATEMENTS = 100;
const WITH_PROVISIONAL = 100;

/** Límites del encargo, en milisegundos. */
const COLD_LIMIT_MS = 500;
const CACHED_LIMIT_MS = 50;

const COLD_RUNS = 7;
const CACHED_RUNS = 21;

const symbolOf = (n: number) => `P${String(n).padStart(3, '0')}`;
const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
};

describe('Filtro de acciones: rendimiento (integración: API real + PostgreSQL)', () => {
  let api: TestApi;
  let seedUniverse: number;
  /** La primera petición con todos los datos cargados (la más fría: planes y conexiones sin calentar). */
  let firstColdMs: number;

  const get = (query = '') => request(api.baseUrl).get(`/api/v1/screener${query}`);
  const resetCache = () =>
    (api.app.get(ScreenerService) as unknown as { cache: TtlCache<unknown> }).cache.clear();
  /** Milisegundos que tarda una petición completa (HTTP, cálculo y JSON), ya comprobado el 200. */
  const timed = async (query = ''): Promise<{ ms: number; body: ScreenerResponse }> => {
    const start = performance.now();
    const response = await get(query).expect(200);
    return { ms: performance.now() - start, body: response.body as ScreenerResponse };
  };

  beforeAll(async () => {
    api = await startTestApi();
    const prisma = api.prisma;
    seedUniverse = (await timed()).body.universe;
    resetCache();

    await prisma.instrument.createMany({
      data: Array.from({ length: STOCKS + ETFS }, (_unused, n) => ({
        symbol: symbolOf(n),
        name: `Valor de prueba ${n}`,
        exchange: n >= STOCKS ? 'NYSE ARCA' : n % 2 === 0 ? 'NYSE' : 'NASDAQ',
        micCode: n >= STOCKS ? 'ARCX' : n % 2 === 0 ? 'XNYS' : 'XNAS',
        type: n >= STOCKS ? ('etf' as const) : ('stock' as const),
        currency: 'USD',
      })),
    });
    const rows = await prisma.instrument.findMany({
      where: { symbol: { startsWith: 'P' }, name: { startsWith: 'Valor de prueba' } },
      select: { id: true, symbol: true },
      orderBy: { symbol: 'asc' },
    });
    expect(rows).toHaveLength(STOCKS + ETFS);
    const idOf = (n: number) => (rows[n] as { id: number }).id;

    await prisma.quoteLatest.createMany({
      data: rows.map((row, n) => ({
        instrumentId: row.id,
        price: 100 + (n % 50),
        change: 1,
        changePercent: ((n % 9) - 4) / 2,
        volume: 1_000_000 + n * 1000,
        previousClose: 99 + (n % 50),
        dayHigh: 102 + (n % 50),
        dayLow: 98 + (n % 50),
        quotedAt: QUOTED_AT,
      })),
    });
    await prisma.companyProfile.createMany({
      data: Array.from({ length: STOCKS }, (_unused, n) => ({
        instrumentId: idOf(n),
        cik: String(n).padStart(10, '0'),
        legalName: `Valor de prueba ${n} Inc.`,
        industry: `Industria ${n % 12}`,
        sharesOutstanding: 100_000_000 + n * 1_000_000,
        marketCap: 1_000_000_000 * (1 + ((n * 37) % 1000)),
        beta: 1,
      })),
    });

    // 300 velas diarias por valor (días naturales hasta el 2026-03-31, todas dentro de los 365 días).
    await prisma.$executeRaw`
      INSERT INTO candles_1d (instrument_id, time, open, high, low, close, volume)
      SELECT i.id,
             (DATE '2026-03-31' - ((${CANDLES - 1}::int) - n.n))::timestamp AT TIME ZONE 'UTC',
             close - 0.3, close + 1.5, close - 1.5, close, 1000000 + n.n * 100
      FROM instruments i
      CROSS JOIN generate_series(0, ${CANDLES - 1}::int) AS n(n)
      CROSS JOIN LATERAL (
        SELECT 100 + 20 * sin(n.n / 10.0 + i.id) + n.n * 0.05 AS close
      ) c
      WHERE i.name LIKE 'Valor de prueba%'`;

    // Una sesión de velas de 1 minuto (la provisional de hoy) en las primeras 100 acciones.
    await prisma.$executeRaw`
      INSERT INTO candles_1m (instrument_id, time, open, high, low, close, volume)
      SELECT i.id, t.t, 100, 101, 99, 100 + (extract(minute FROM t.t))::float / 100, 1000
      FROM instruments i
      CROSS JOIN generate_series(
        TIMESTAMPTZ '2026-04-01 13:30:00+00', TIMESTAMPTZ '2026-04-01 19:59:00+00', INTERVAL '1 minute'
      ) AS t(t)
      WHERE i.symbol = ANY(${Array.from({ length: WITH_PROVISIONAL }, (_unused, n) => symbolOf(n))})`;

    // Estados financieros: todo el histórico de AAPL (anual y trimestral) copiado a 100 acciones.
    const aapl = await prisma.instrument.findUniqueOrThrow({ where: { symbol: 'AAPL' } });
    await prisma.$executeRaw`
      INSERT INTO financial_statements
        (instrument_id, period_type, period_end, fiscal_year, fiscal_period, form, filed_at,
         accession, derived, data, updated_at)
      SELECT t.id, f.period_type, f.period_end, f.fiscal_year, f.fiscal_period, f.form, f.filed_at,
             f.accession, f.derived, f.data, f.updated_at
      FROM financial_statements f
      CROSS JOIN instruments t
      WHERE f.instrument_id = ${aapl.id}
        AND t.symbol = ANY(${Array.from({ length: WITH_STATEMENTS }, (_unused, n) => symbolOf(n))})`;
    await prisma.$executeRaw`ANALYZE`;
    resetCache();
    firstColdMs = (await timed()).ms;
    resetCache();
  }, 120_000);

  afterAll(async () => {
    await api.stop();
  });

  it('los datos de la prueba son los previstos (300 valores × 300 velas; estados para 100)', async () => {
    const prisma = api.prisma;
    const [candles] = await prisma.$queryRaw<{ n: number; per: number }[]>(
      Prisma.sql`SELECT count(*)::int AS n, min(c)::int AS per FROM (
        SELECT count(*) AS c FROM candles_1d d JOIN instruments i ON i.id = d.instrument_id
        WHERE i.name LIKE 'Valor de prueba%' GROUP BY d.instrument_id) x`,
    );
    const [statements] = await prisma.$queryRaw<
      { stocks: number; annual: number; quarter: number }[]
    >(
      Prisma.sql`SELECT count(DISTINCT instrument_id) FILTER (WHERE i.name LIKE 'Valor de prueba%')::int AS stocks,
        count(*) FILTER (WHERE period_type = 'annual' AND i.name LIKE 'Valor de prueba%')::int AS annual,
        count(*) FILTER (WHERE period_type = 'quarter' AND i.name LIKE 'Valor de prueba%')::int AS quarter
        FROM financial_statements s JOIN instruments i ON i.id = s.instrument_id`,
    );

    expect(candles).toEqual({ n: STOCKS + ETFS, per: CANDLES });
    expect(statements?.stocks).toBe(WITH_STATEMENTS);
    // Más historial del que se lee (3 años y 8 trimestres por acción).
    expect(statements?.annual).toBeGreaterThan(WITH_STATEMENTS * 3);
    expect(statements?.quarter).toBeGreaterThan(WITH_STATEMENTS * 8);
  });

  it('el resultado es correcto a esta escala (y la vela provisional entra solo donde hay velas de 1 minuto)', async () => {
    resetCache();
    const { body } = await timed();
    const bySymbol = new Map(body.rows.map((row) => [row.symbol, row]));

    expect(body.universe).toBe(seedUniverse + STOCKS + ETFS);
    expect(body.rows).toHaveLength(body.universe);
    expect(body.truncated).toBe(false);
    // Con provisional: el último cierre es el de la última vela de 1 minuto (19:59 UTC → 100,59).
    expect(bySymbol.get(symbolOf(0))?.sparkline).toHaveLength(30);
    expect(bySymbol.get(symbolOf(0))?.sparkline.at(-1)).toBeCloseTo(100.59, 8);
    // Sin velas de 1 minuto: el último cierre es el de la última vela diaria.
    const [daily] = await api.prisma.$queryRaw<{ close: number }[]>(
      Prisma.sql`SELECT d.close FROM candles_1d d JOIN instruments i ON i.id = d.instrument_id
        WHERE i.symbol = ${symbolOf(150)} ORDER BY d.time DESC LIMIT 1`,
    );
    expect(bySymbol.get(symbolOf(150))?.sparkline.at(-1)).toBe(daily?.close);
    // Con 300 velas hay RSI, las dos medias y los tres rendimientos.
    expect(bySymbol.get(symbolOf(150))).toMatchObject({
      rsi: expect.any(Number) as number,
      sma50: expect.any(Number) as number,
      sma200: expect.any(Number) as number,
      perf1m: expect.any(Number) as number,
      perf3m: expect.any(Number) as number,
      perf1y: expect.any(Number) as number,
    });
    // Ratios solo donde hay estados (las 100 primeras acciones); ni los demás ni los ETF.
    expect(bySymbol.get(symbolOf(0))?.pe).not.toBeNull();
    expect(bySymbol.get(symbolOf(99))?.pe).not.toBeNull();
    expect(bySymbol.get(symbolOf(100))?.pe).toBeNull();
    expect(bySymbol.get(symbolOf(STOCKS))?.pe).toBeNull();
    expect(
      (await timed(`?tipo=etf`)).body.rows.filter((row) => row.symbol.startsWith('P')),
    ).toHaveLength(ETFS);
  });

  it('con la caché fría hace 4 consultas SQL para todo el universo (nunca una por valor)', async () => {
    const spy = vi.spyOn(api.prisma, '$queryRaw');
    try {
      resetCache();
      await timed();
      const cold = spy.mock.calls.length;
      spy.mockClear();
      await timed();
      const cached = spy.mock.calls.length;

      // Universo, velas, estados financieros y máximos y mínimos de 52 semanas.
      expect(cold).toBe(4);
      expect(cached).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it(`caché fría por debajo de ${COLD_LIMIT_MS} ms y caché caliente por debajo de ${CACHED_LIMIT_MS} ms`, async () => {
    // La primera petición con caché fría tras arrancar el servidor ya la pagó el test anterior;
    // aquí se mide también la primera de todas con una BD que ya se ha usado, y las repetidas.
    const cold: number[] = [];
    for (let run = 0; run < COLD_RUNS; run += 1) {
      resetCache();
      cold.push((await timed()).ms);
    }
    const cached: number[] = [];
    for (let run = 0; run < CACHED_RUNS; run += 1) cached.push((await timed()).ms);
    // Con un filtro activo y otro orden (se aplican sobre las filas ya calculadas).
    const filtered: number[] = [];
    for (let run = 0; run < CACHED_RUNS; run += 1) {
      filtered.push((await timed('?tipo=accion&cap_min=100000&rsi_min=30&orden=rsi&dir=asc')).ms);
    }

    const figures = (values: number[]) =>
      `min ${Math.min(...values).toFixed(1)} / mediana ${median(values).toFixed(1)} / máx ${Math.max(...values).toFixed(1)} ms`;
    console.info(
      [
        `Rendimiento del filtro con ${seedUniverse + STOCKS + ETFS} valores (${CANDLES} velas, estados de ${WITH_STATEMENTS}):`,
        `  primera petición con los datos recién cargados: ${firstColdMs.toFixed(1)} ms`,
        `  caché fría (${COLD_RUNS} veces):      ${figures(cold)}`,
        `  caché caliente (${CACHED_RUNS} veces): ${figures(cached)}`,
        `  con filtro y orden (${CACHED_RUNS} veces): ${figures(filtered)}`,
      ].join('\n'),
    );

    // La primera de todas (planes de consulta sin calentar) puede rozar el límite si la máquina anda
    // ocupada: solo se le exige no ser patológica; el límite estricto es para la mediana.
    expect(firstColdMs).toBeLessThan(COLD_LIMIT_MS * 2);
    expect(median(cold)).toBeLessThan(COLD_LIMIT_MS);
    expect(Math.max(...cold)).toBeLessThan(COLD_LIMIT_MS * 2);
    expect(median(cached)).toBeLessThan(CACHED_LIMIT_MS);
    expect(median(filtered)).toBeLessThan(CACHED_LIMIT_MS);
  });
});
