import type { FinancialStatementRow, MarketDataKind } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import type { ProfileRow, QuoteSnapshot } from './fundamentals.types';
import { toStatementRow } from './mappers';
import { buildRatios, readPrice } from './ratios';

const QUOTED_AT = new Date('2026-12-07T15:00:00.000Z');
const PROFILE_FETCHED_AT = new Date('2026-12-05T10:00:00.000Z');
const quote = (price = 200): QuoteSnapshot => ({ price, quotedAt: QUOTED_AT });

const profile = (overrides: Partial<ProfileRow> = {}): ProfileRow => ({
  cik: '0000000001',
  legalName: 'Empresa de Prueba',
  sicCode: '3571',
  sicDescription: null,
  industry: null,
  fiscalYearEnd: null,
  stateOfIncorporation: null,
  website: null,
  ipoDate: null,
  sharesOutstanding: 1_000_000_000,
  marketCap: 150_000_000_000,
  beta: 1.2,
  ...overrides,
});

/** Cuatro trimestres consecutivos más cuatro del año anterior, con cifras redondas. */
function quarters(): FinancialStatementRow[] {
  const ends = [
    '2026-09-30',
    '2026-06-30',
    '2026-03-31',
    '2025-12-31',
    '2025-09-30',
    '2025-06-30',
    '2025-03-31',
    '2024-12-31',
  ];
  return ends.map((periodEnd, index) =>
    toStatementRow({
      periodType: 'quarter',
      periodEnd: new Date(`${periodEnd}T00:00:00.000Z`),
      fiscalYear: Number(periodEnd.slice(0, 4)),
      fiscalPeriod: 'Q1',
      form: '10-Q',
      filedAt: null,
      derived: false,
      data: {
        income: {
          revenue: index < 4 ? 30e9 : 25e9,
          grossProfit: index < 4 ? 15e9 : 12.5e9,
          operatingIncome: 9e9,
          netIncome: 8e9,
          epsDiluted: index < 4 ? 2 : 1.5,
        },
        balance: {
          cash: 20e9,
          shortTermDebt: 5e9,
          longTermDebt: 45e9,
          equity: 60e9,
          totalAssets: 200e9,
          totalCurrentAssets: 80e9,
          totalCurrentLiabilities: 40e9,
          sharesOutstanding: 1e9,
        },
        cashflow: {
          operatingCashFlow: 10e9,
          capex: 2e9,
          depreciationAmortization: 1e9,
          dividendsPaid: 1e9,
        },
      },
    }),
  );
}

describe('readPrice', () => {
  // La cotización (7 dic) es más nueva que el perfil (5 dic) salvo que el test diga otra cosa.
  const NEWER_PROFILE = new Date('2026-12-08T10:00:00.000Z');

  describe('con cotizaciones reales', () => {
    it('usa la cotización si es más reciente que el perfil: fuente quote y su fecha', () => {
      expect(readPrice(quote(200), profile(), PROFILE_FETCHED_AT, 'real')).toEqual({
        price: 200,
        asOf: QUOTED_AT,
        source: 'quote',
      });
    });

    it('si el perfil es más reciente que la cotización, gana el perfil (una cotización vieja no gana)', () => {
      const reading = readPrice(
        quote(200),
        profile({ marketCap: 450e9, sharesOutstanding: 1e9 }),
        NEWER_PROFILE,
        'real',
      );

      expect(reading).toEqual({ price: 450, asOf: NEWER_PROFILE, source: 'profile' });
    });

    it('con la misma fecha gana la cotización', () => {
      expect(readPrice(quote(200), profile(), QUOTED_AT, 'real').source).toBe('quote');
    });

    it('si el perfil no tiene fecha, no puede ser más reciente: gana la cotización', () => {
      expect(readPrice(quote(200), profile(), null, 'real')).toMatchObject({
        price: 200,
        source: 'quote',
      });
    });

    it('sin cotización usa el precio implícito del perfil: capitalización / acciones, con la fecha de Finnhub', () => {
      const reading = readPrice(
        null,
        profile({ marketCap: 150e9, sharesOutstanding: 1e9 }),
        PROFILE_FETCHED_AT,
        'real',
      );

      expect(reading).toEqual({ price: 150, asOf: PROFILE_FETCHED_AT, source: 'profile' });
    });

    it('con una cotización de precio 0, negativo o no finito usa el perfil, aunque sea más viejo', () => {
      for (const price of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(readPrice(quote(price), profile(), PROFILE_FETCHED_AT, 'real').source).toBe(
          'profile',
        );
      }
    });

    it('con cotización y un perfil sin precio válido, la cotización', () => {
      expect(
        readPrice(quote(200), profile({ sharesOutstanding: null }), NEWER_PROFILE, 'real'),
      ).toMatchObject({ price: 200, source: 'quote' });
    });

    it('sin cotización ni perfil, no hay precio', () => {
      expect(readPrice(null, null, null, 'real')).toEqual({
        price: null,
        asOf: null,
        source: null,
      });
    });
  });

  it('sin valor registrado (null) se comporta como real', () => {
    const profileNewest = new Date('2026-12-09T00:00:00.000Z');

    expect(readPrice(quote(200), profile(), PROFILE_FETCHED_AT, null)).toMatchObject({
      source: 'quote',
    });
    expect(readPrice(quote(200), profile(), profileNewest, null)).toMatchObject({
      source: 'profile',
    });
    expect(readPrice(null, null, null, null).price).toBeNull();
  });

  describe('con cotizaciones simuladas (mock)', () => {
    it('nunca usa la cotización: con perfil, el precio implícito del perfil', () => {
      const reading = readPrice(
        quote(214.67),
        profile({ marketCap: 450e9, sharesOutstanding: 1e9 }),
        PROFILE_FETCHED_AT,
        'mock',
      );

      expect(reading).toEqual({ price: 450, asOf: PROFILE_FETCHED_AT, source: 'profile' });
    });

    it('aunque la cotización sea mucho más reciente que el perfil, no se usa', () => {
      const reading = readPrice(
        quote(200),
        profile(),
        new Date('2020-01-01T00:00:00.000Z'),
        'mock',
      );

      expect(reading.source).toBe('profile');
      expect(reading.price).not.toBe(200);
    });

    it('sin perfil (o con un perfil sin precio) no hay precio, aunque haya cotización', () => {
      const none = { price: null, asOf: null, source: null };

      expect(readPrice(quote(200), null, null, 'mock')).toEqual(none);
      expect(
        readPrice(quote(200), profile({ marketCap: null }), PROFILE_FETCHED_AT, 'mock'),
      ).toEqual(none);
      expect(
        readPrice(quote(200), profile({ sharesOutstanding: 0 }), PROFILE_FETCHED_AT, 'mock'),
      ).toEqual(none);
    });

    it('el precio del perfil puede salir sin fecha si no consta cuándo se cargó', () => {
      expect(readPrice(null, profile(), null, 'mock')).toMatchObject({
        source: 'profile',
        asOf: null,
      });
    });
  });

  it.each([
    ['sin capitalización', { marketCap: null }],
    ['sin acciones', { sharesOutstanding: null }],
    ['con acciones a 0', { sharesOutstanding: 0 }],
    ['con capitalización a 0', { marketCap: 0 }],
    ['con capitalización negativa', { marketCap: -1 }],
  ])('un perfil %s no da precio', (_name, overrides) => {
    for (const kind of ['real', 'mock', null] as const) {
      expect(readPrice(null, profile(overrides), PROFILE_FETCHED_AT, kind)).toEqual({
        price: null,
        asOf: null,
        source: null,
      });
    }
  });
});

describe('buildRatios', () => {
  const base = {
    annual: [],
    quarter: quarters(),
    profileFetchedAt: PROFILE_FETCHED_AT,
    marketDataKind: 'real' as MarketDataKind | null,
    isFinancial: false,
  };

  it('con cotización: precio, fecha y fuente quote, y los ratios de precio calculados', () => {
    const ratios = buildRatios({ ...base, quote: quote(200), profile: profile() });

    expect(ratios).toMatchObject({
      price: 200,
      asOf: '2026-12-07T15:00:00.000Z',
      priceSource: 'quote',
      beta: 1.2,
    });
    // BPA TTM = 8 → P/E = 25; capitalización = 200 × 1.000 M de acciones; ingresos TTM = 120.000 M
    expect(ratios.pe).toBeCloseTo(25, 6);
    expect(ratios.ps).toBeCloseTo((200 * 1e9) / 120e9, 6);
    expect(ratios.pb).not.toBeNull();
    expect(ratios.evEbitda).not.toBeNull();
  });

  it('con cotización viva no usa la capitalización vieja del perfil: capitalización = precio × acciones', () => {
    const live = buildRatios({
      ...base,
      quote: quote(300),
      profile: profile({ marketCap: 150e9 }),
    });

    expect(live.ps).toBeCloseTo((300 * 1e9) / 120e9, 6);
  });

  it('sin cotización usa el precio implícito del perfil (fuente profile, fecha de Finnhub)', () => {
    const ratios = buildRatios({ ...base, quote: null, profile: profile() });

    expect(ratios).toMatchObject({
      price: 150,
      asOf: '2026-12-05T10:00:00.000Z',
      priceSource: 'profile',
    });
    expect(ratios.pe).toBeCloseTo(150 / 8, 6);
  });

  it('con cotizaciones simuladas (mock) calcula los ratios con el precio del perfil, no con la cotización', () => {
    const ratios = buildRatios({
      ...base,
      marketDataKind: 'mock',
      quote: quote(999),
      profile: profile({ marketCap: 400e9, sharesOutstanding: 1e9 }),
    });

    expect(ratios).toMatchObject({
      price: 400,
      asOf: '2026-12-05T10:00:00.000Z',
      priceSource: 'profile',
    });
    // BPA TTM = 8 → P/E = 400 / 8 = 50 (con la cotización inventada saldría 999 / 8)
    expect(ratios.pe).toBeCloseTo(50, 6);
  });

  it('con cotizaciones simuladas y sin perfil, los ratios de precio son null y los demás se calculan', () => {
    const ratios = buildRatios({
      ...base,
      marketDataKind: 'mock',
      quote: quote(999),
      profile: null,
    });

    expect(ratios).toMatchObject({ price: null, asOf: null, priceSource: null });
    expect(ratios.pe).toBeNull();
    expect(ratios.ps).toBeNull();
    expect(ratios.evEbitda).toBeNull();
    expect(ratios.netMargin).toBeCloseTo(8 / 30, 6);
  });

  it('con cotizaciones reales y un perfil más nuevo que la cotización, usa el perfil', () => {
    const ratios = buildRatios({
      ...base,
      quote: quote(999),
      profile: profile({ marketCap: 400e9, sharesOutstanding: 1e9 }),
      profileFetchedAt: new Date('2026-12-08T00:00:00.000Z'),
    });

    expect(ratios).toMatchObject({ price: 400, priceSource: 'profile' });
    expect(ratios.pe).toBeCloseTo(50, 6);
  });

  it('sin precio de ningún tipo, los ratios de precio son null y los demás se calculan igual', () => {
    const ratios = buildRatios({ ...base, quote: null, profile: null });

    expect(ratios).toMatchObject({ price: null, asOf: null, priceSource: null });
    for (const key of [
      'pe',
      'ps',
      'pb',
      'evEbitda',
      'freeCashFlowYield',
      'dividendYield',
    ] as const) {
      expect(ratios[key]).toBeNull();
    }
    expect(ratios.grossMargin).toBeCloseTo(0.5, 6);
    expect(ratios.operatingMargin).toBeCloseTo(0.3, 6);
    expect(ratios.netMargin).toBeCloseTo(8 / 30, 6);
    expect(ratios.currentRatio).toBeCloseTo(2, 6);
    expect(ratios.debtToEquity).toBeCloseTo(50 / 60, 6);
    expect(ratios.roe).not.toBeNull();
    expect(ratios.revenueGrowthYoY).toBeCloseTo(0.2, 6);
  });

  it('la beta del perfil entra; sin perfil es null', () => {
    expect(buildRatios({ ...base, quote: null, profile: profile({ beta: 0.8 }) }).beta).toBe(0.8);
    expect(buildRatios({ ...base, quote: null, profile: null }).beta).toBeNull();
  });

  describe('entidades financieras (SIC 6000-6799)', () => {
    it('debtToEquity y evEbitda son null (no son significativos); los demás ratios no cambian', () => {
      const regular = buildRatios({ ...base, quote: quote(), profile: profile() });
      const bank = buildRatios({
        ...base,
        quote: quote(),
        profile: profile({ sicCode: '6021' }),
        isFinancial: true,
      });

      expect(regular.debtToEquity).not.toBeNull();
      expect(regular.evEbitda).not.toBeNull();
      expect(bank.debtToEquity).toBeNull();
      expect(bank.evEbitda).toBeNull();
      expect(bank.pe).toBe(regular.pe);
      expect(bank.pb).toBe(regular.pb);
      expect(bank.roe).toBe(regular.roe);
      expect(bank.netMargin).toBe(regular.netMargin);
      expect(bank.priceSource).toBe('quote');
    });
  });

  it('partidas ausentes (sin shortTermDebt) no rompen el cálculo', () => {
    const rows = quarters().map((row) => ({
      ...row,
      balance: { ...row.balance, shortTermDebt: null },
    }));

    const ratios = buildRatios({ ...base, quarter: rows, quote: quote(), profile: profile() });

    expect(ratios.debtToEquity).toBeCloseTo(45 / 60, 6);
  });

  it('nunca devuelve NaN ni Infinity', () => {
    const ratios = buildRatios({ ...base, quote: quote(), profile: profile() });

    for (const value of Object.values(ratios)) {
      if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
    }
  });
});
