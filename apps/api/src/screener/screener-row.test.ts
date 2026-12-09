import { describe, expect, it } from 'vitest';

import type { StatementDbRow } from '../fundamentals/fundamentals.types';
import { buildScreenerRow, valuationRatios, type StatementSet } from './screener-row';
import type { UniverseRecord } from './screener.types';

const QUOTED_AT = new Date('2026-12-10T21:00:00.000Z');

const record = (overrides: Partial<UniverseRecord> = {}): UniverseRecord => ({
  id: 1,
  symbol: 'AAPL',
  name: 'Apple Inc.',
  type: 'stock',
  exchange: 'NASDAQ',
  currency: 'USD',
  price: 200,
  changePercent: 1.5,
  volume: 50_000_000,
  quotedAt: QUOTED_AT,
  hasProfile: true,
  industry: 'Technology',
  marketCap: 3_000_000_000_000,
  sharesOutstanding: 15_000_000_000,
  beta: 1.1,
  sicCode: '3571',
  profileFetchedAt: new Date('2026-12-05T10:00:00.000Z'),
  ...overrides,
});

/** Cuatro trimestres seguidos: BPA 2 y dividendo 0,5 por trimestre (TTM: BPA 8 y dividendo 2). */
function statements(): StatementSet {
  const quarter: StatementDbRow[] = ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31'].map(
    (periodEnd) => ({
      periodType: 'quarter',
      periodEnd: new Date(`${periodEnd}T00:00:00.000Z`),
      fiscalYear: Number(periodEnd.slice(0, 4)),
      fiscalPeriod: 'Q1',
      form: '10-Q',
      filedAt: null,
      derived: false,
      data: {
        income: { revenue: 30e9, netIncome: 8e9, epsDiluted: 2 },
        balance: { equity: 60e9, sharesOutstanding: 1e9 },
        cashflow: { dividendPerShare: 0.5, dividendsPaid: 1e9 },
      },
    }),
  );
  return { annual: [], quarter };
}

/** Cierres 1..n. */
const ramp = (n: number) => Array.from({ length: n }, (_unused, index) => index + 1);

describe('valuationRatios (P/E y rendimiento por dividendo, como la pestaña Ratios)', () => {
  it('P/E = precio / BPA de los últimos cuatro trimestres', () => {
    expect(valuationRatios(record(), statements(), 'real').pe).toBeCloseTo(200 / 8, 10);
  });

  it('el rendimiento por dividendo va en PORCENTAJE: 2 / 200 = 1 %, no 0.01', () => {
    expect(valuationRatios(record(), statements(), 'real').dividendYield).toBeCloseTo(1, 10);
  });

  it('con otro precio cambian los dos', () => {
    const ratios = valuationRatios(record({ price: 100 }), statements(), 'real');
    expect(ratios.pe).toBeCloseTo(12.5, 10);
    expect(ratios.dividendYield).toBeCloseTo(2, 10);
  });

  it('sin estados financieros no hay ratios (como en la pestaña)', () => {
    expect(valuationRatios(record(), undefined, 'real')).toEqual({ pe: null, dividendYield: null });
    expect(valuationRatios(record(), { annual: [], quarter: [] }, 'real')).toEqual({
      pe: null,
      dividendYield: null,
    });
  });

  it('un BPA negativo o cero no da P/E', () => {
    const losing = statements();
    for (const row of losing.quarter) {
      (row.data as { income: { epsDiluted: number } }).income.epsDiluted = -1;
    }
    expect(valuationRatios(record(), losing, 'real').pe).toBeNull();
  });

  it('con cotizaciones simuladas (mock) usa el precio implícito del perfil, no la cotización', () => {
    // Perfil: 3 billones / 15 mil millones de acciones = 200... se usa 100 de cotización simulada para distinguir.
    const ratios = valuationRatios(
      record({ price: 100, marketCap: 3_000_000_000_000, sharesOutstanding: 10_000_000_000 }),
      statements(),
      'mock',
    );
    // Precio del perfil: 300; P/E = 300 / 8.
    expect(ratios.pe).toBeCloseTo(300 / 8, 10);
  });

  it('sin cotización usa el precio implícito del perfil', () => {
    const ratios = valuationRatios(
      record({
        price: null,
        quotedAt: null,
        marketCap: 1_600_000_000_000,
        sharesOutstanding: 8_000_000_000,
      }),
      statements(),
      'real',
    );
    expect(ratios.pe).toBeCloseTo(200 / 8, 10);
  });

  it('sin cotización ni perfil no hay precio: sin P/E ni rendimiento', () => {
    const ratios = valuationRatios(
      record({
        price: null,
        quotedAt: null,
        hasProfile: false,
        marketCap: null,
        sharesOutstanding: null,
      }),
      statements(),
      'real',
    );
    expect(ratios).toEqual({ pe: null, dividendYield: null });
  });
});

describe('buildScreenerRow', () => {
  const build = (overrides: Partial<Parameters<typeof buildScreenerRow>[0]> = {}) =>
    buildScreenerRow({
      record: record(),
      closes: ramp(300),
      range52w: { high: 300, low: 50 },
      statements: statements(),
      marketDataKind: 'real',
      ...overrides,
    });

  it('copia los datos del instrumento, la cotización y el perfil', () => {
    expect(build()).toMatchObject({
      symbol: 'AAPL',
      name: 'Apple Inc.',
      type: 'stock',
      exchange: 'NASDAQ',
      currency: 'USD',
      price: 200,
      changePercent: 1.5,
      volume: 50_000_000,
      quotedAt: '2026-12-10T21:00:00.000Z',
      marketCap: 3_000_000_000_000,
      industry: 'Technology',
    });
  });

  it('dailyOnly es lo contrario de supportsIntraday: solo los ETF UCITS de Londres tienen cierre diario', () => {
    expect(build().dailyOnly).toBe(false);
    expect(build({ record: record({ symbol: 'SPY', type: 'etf' }) }).dailyOnly).toBe(false);
    for (const symbol of ['CSPX.L', 'VUAA.L', 'EXUS.DE']) {
      expect(build({ record: record({ symbol, type: 'etf' }) }).dailyOnly, symbol).toBe(true);
    }
    expect(build({ record: record({ symbol: 'VOO', type: 'etf' }) }).dailyOnly).toBe(false);
  });

  it('deja mine y stale a false: los decide la petición y el conjunto', () => {
    expect(build()).toMatchObject({ mine: false, stale: false });
  });

  it('calcula las medias y si el precio está por encima', () => {
    const row = build();
    expect(row.sma50).toBe(275.5);
    expect(row.sma200).toBe(200.5);
    // Precio 200: por debajo de la SMA 50 (275,5) y de la SMA 200 (200,5).
    expect(row.aboveSma50).toBe(false);
    expect(row.aboveSma200).toBe(false);
    expect(build({ record: record({ price: 210 }) }).aboveSma200).toBe(true);
  });

  it('el máximo y el mínimo de 52 semanas son los dados, y la distancia al máximo sale del precio', () => {
    const row = build({ range52w: { high: 250, low: 150 } });
    expect(row.high52w).toBe(250);
    expect(row.low52w).toBe(150);
    expect(row.distanceFromHigh).toBeCloseTo((200 / 250 - 1) * 100, 10);
  });

  it('el minigráfico lleva los últimos 30 cierres', () => {
    expect(build().sparkline).toEqual(ramp(300).slice(-30));
  });

  it('un valor solo con perfil (sin cotización): precio, cambio, volumen y hora nulos; sigue con capitalización', () => {
    const row = build({
      record: record({ price: null, changePercent: null, volume: null, quotedAt: null }),
      closes: [],
      range52w: undefined,
    });
    expect(row).toMatchObject({
      price: null,
      changePercent: null,
      volume: null,
      quotedAt: null,
      marketCap: 3_000_000_000_000,
      industry: 'Technology',
      aboveSma50: null,
      aboveSma200: null,
      high52w: null,
      low52w: null,
      distanceFromHigh: null,
      rsi: null,
      sparkline: [],
    });
  });

  it('un valor solo con cotización (sin perfil ni velas): capitalización e industria nulas', () => {
    const row = build({
      record: record({
        hasProfile: false,
        marketCap: null,
        industry: null,
        sharesOutstanding: null,
        beta: null,
        sicCode: null,
      }),
      closes: [],
      range52w: undefined,
      statements: undefined,
    });
    expect(row).toMatchObject({
      price: 200,
      marketCap: null,
      industry: null,
      pe: null,
      dividendYield: null,
      sma50: null,
      perf1y: null,
    });
  });

  it('sin precio, las medias se calculan pero aboveSma* y la distancia son null', () => {
    const row = build({ record: record({ price: null, quotedAt: null }) });
    expect(row.sma50).toBe(275.5);
    expect(row.aboveSma50).toBeNull();
    expect(row.distanceFromHigh).toBeNull();
  });

  it('descarta valores que no son números finitos', () => {
    const row = build({
      record: record({
        changePercent: Number.NaN,
        volume: Number.POSITIVE_INFINITY,
        marketCap: Number.NaN,
      }),
    });
    expect(row).toMatchObject({ changePercent: null, volume: null, marketCap: null });
  });

  it('un ETF no tiene P/E, rendimiento ni capitalización aunque haya cotización', () => {
    const row = build({
      record: record({
        symbol: 'SPY',
        type: 'etf',
        hasProfile: false,
        marketCap: null,
        industry: null,
        sicCode: null,
        sharesOutstanding: null,
        beta: null,
      }),
      statements: undefined,
    });
    expect(row).toMatchObject({ type: 'etf', marketCap: null, pe: null, dividendYield: null });
  });
});
