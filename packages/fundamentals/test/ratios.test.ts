import { describe, expect, it } from 'vitest';

import {
  BALANCE_ITEMS,
  CASHFLOW_ITEMS,
  INCOME_ITEMS,
  type BalanceValues,
  type CashflowValues,
  type FinancialStatementRow,
  type FiscalPeriod,
  type IncomeValues,
} from '@invertir/shared';

import { computeRatios, computeRatiosHistory, computeTtm, totalDebt } from '../src';
import { fixture, normalizeFixture } from './helpers';

// ---------------------------------------------------------------------------------------------
// Filas sintéticas
// ---------------------------------------------------------------------------------------------

interface RowSpec {
  income?: Partial<IncomeValues>;
  balance?: Partial<BalanceValues>;
  cashflow?: Partial<CashflowValues>;
}

function blank<K extends string>(items: readonly { key: K }[]): Record<K, number | null> {
  return Object.fromEntries(items.map((item) => [item.key, null])) as Record<K, number | null>;
}

function makeRow(
  periodType: 'annual' | 'quarter',
  periodEnd: string,
  fiscalYear: number,
  fiscalPeriod: FiscalPeriod,
  spec: RowSpec = {},
): FinancialStatementRow {
  return {
    periodType,
    fiscalYear,
    fiscalPeriod,
    periodEnd,
    derived: false,
    income: { ...blank(INCOME_ITEMS), ...spec.income },
    balance: { ...blank(BALANCE_ITEMS), ...spec.balance },
    cashflow: { ...blank(CASHFLOW_ITEMS), ...spec.cashflow },
  };
}

/** Ocho trimestres consecutivos (2025-03-31 a 2026-12-31), del más reciente al más antiguo. */
function eightQuarters(perQuarter: (index: number) => RowSpec): FinancialStatementRow[] {
  const ends = [
    ['2026-12-31', 2026, 'Q4'],
    ['2026-09-30', 2026, 'Q3'],
    ['2026-06-30', 2026, 'Q2'],
    ['2026-03-31', 2026, 'Q1'],
    ['2025-12-31', 2025, 'Q4'],
    ['2025-09-30', 2025, 'Q3'],
    ['2025-06-30', 2025, 'Q2'],
    ['2025-03-31', 2025, 'Q1'],
  ] as const;
  return ends.map(([end, year, period], i) => makeRow('quarter', end, year, period, perQuarter(i)));
}

const BASE_BALANCE: Partial<BalanceValues> = {
  cash: 200,
  shortTermInvestments: 50,
  totalCurrentAssets: 600,
  totalCurrentLiabilities: 300,
  totalAssets: 2_000,
  longTermDebt: 400,
  equity: 1_000,
  sharesOutstanding: 100,
};

describe('computeTtm', () => {
  const quarters = eightQuarters((i) => ({
    income: { revenue: 100 + i, netIncome: 10, epsDiluted: 0.1 },
    cashflow: { operatingCashFlow: 20, capex: 5 },
  }));

  it('suma los 4 trimestres más recientes', () => {
    const ttm = computeTtm([], quarters);
    expect(ttm?.basis).toBe('quarters');
    expect(ttm?.periodEnd).toBe('2026-12-31');
    expect(ttm?.income.revenue).toBe(100 + 101 + 102 + 103);
    expect(ttm?.income.epsDiluted).toBeCloseTo(0.4, 10);
    expect(ttm?.cashflow.freeCashFlow).toBe(60);
  });

  it('el TTM de un año antes usa los 4 trimestres anteriores', () => {
    const previous = computeTtm([], quarters, 1);
    expect(previous?.income.revenue).toBe(104 + 105 + 106 + 107);
    expect(previous?.periodEnd).toBe('2025-12-31');
  });

  it('una partida que falta en un trimestre es null en el TTM', () => {
    const rows = eightQuarters((i) => ({
      income: { revenue: 100, netIncome: i === 2 ? null : 10 },
    }));
    const ttm = computeTtm([], rows);
    expect(ttm?.income.revenue).toBe(400);
    expect(ttm?.income.netIncome).toBeNull();
  });

  it('con menos de 4 trimestres usa el último año (y lo dice)', () => {
    const annual = [
      makeRow('annual', '2026-12-31', 2026, 'FY', { income: { revenue: 900 } }),
      makeRow('annual', '2025-12-31', 2025, 'FY', { income: { revenue: 800 } }),
    ];
    const ttm = computeTtm(annual, quarters.slice(0, 3));
    expect(ttm?.basis).toBe('annual');
    expect(ttm?.income.revenue).toBe(900);
    expect(computeTtm(annual, quarters.slice(0, 3), 1)?.income.revenue).toBe(800);
  });

  it('un hueco entre trimestres también cae al último año', () => {
    const gapped = [quarters[0], quarters[1], quarters[3], quarters[4]] as FinancialStatementRow[];
    const annual = [makeRow('annual', '2025-12-31', 2025, 'FY', { income: { revenue: 800 } })];
    expect(computeTtm(annual, gapped)?.basis).toBe('annual');
  });

  it('sin trimestres ni años no hay TTM', () => {
    expect(computeTtm([], [])).toBeNull();
  });

  it('no le importa el orden de las filas', () => {
    const shuffled = [...quarters].reverse();
    expect(computeTtm([], shuffled)?.income.revenue).toBe(406);
  });
});

describe('computeRatios: fórmulas con datos sintéticos', () => {
  // Cuatro trimestres iguales: ingresos 250, utilidad bruta 100, operativa 50, neta 25, BPA 0.25,
  // D&A 10, flujo operativo 40, capex 10, dividendos 5 (0.05 por acción).
  const quarter = eightQuarters((i) => ({
    income: {
      revenue: 250,
      grossProfit: 100,
      operatingIncome: 50,
      netIncome: i < 4 ? 25 : 20,
      epsDiluted: i < 4 ? 0.25 : 0.2,
    },
    cashflow: {
      operatingCashFlow: 40,
      capex: 10,
      depreciationAmortization: 10,
      dividendsPaid: 5,
      dividendPerShare: 0.05,
    },
    balance: i === 0 ? BASE_BALANCE : { equity: 900, totalAssets: 1_800 },
  }));
  const input = { annual: [], quarter, price: 10, beta: 1.2, asOf: '2026-12-07T15:00:00Z' };

  it('múltiplos', () => {
    const r = computeRatios(input);
    // Capitalización = 10 × 100 acciones = 1 000. TTM: ingresos 1 000, BPA 1.00.
    expect(r.pe).toBeCloseTo(10, 10);
    expect(r.ps).toBeCloseTo(1, 10);
    expect(r.pb).toBeCloseTo(1, 10);
    // EV = 1 000 + 400 − (200 + 50) = 1 150; EBITDA = 4 × (50 + 10) → como 50 de operativa + 10 de D&A por trimestre.
    expect(r.evEbitda).toBeCloseTo(1_150 / 240, 10);
  });

  it('márgenes, liquidez y deuda', () => {
    const r = computeRatios(input);
    expect(r.grossMargin).toBeCloseTo(0.4, 10);
    expect(r.operatingMargin).toBeCloseTo(0.2, 10);
    expect(r.netMargin).toBeCloseTo(0.1, 10);
    expect(r.currentRatio).toBeCloseTo(2, 10);
    expect(r.debtToEquity).toBeCloseTo(0.4, 10);
  });

  it('ROE y ROA sobre el promedio de los cierres de los 4 trimestres', () => {
    const r = computeRatios(input);
    // Utilidad TTM 100; capital: (1000 + 900 + 900 + 900) / 4 = 925; activos: (2000 + 1800 × 3) / 4 = 1850.
    expect(r.roe).toBeCloseTo(100 / 925, 10);
    expect(r.roa).toBeCloseTo(100 / 1_850, 10);
  });

  it('flujo de caja libre, dividendo, pago y crecimiento', () => {
    const r = computeRatios(input);
    expect(r.freeCashFlowYield).toBeCloseTo(120 / 1_000, 10); // (4 × (40 − 10)) / capitalización
    expect(r.dividendYield).toBeCloseTo(0.2 / 10, 10);
    expect(r.payoutRatio).toBeCloseTo(20 / 100, 10);
    // Ingresos iguales: 0 %. BPA: 1.00 frente a 0.80.
    expect(r.revenueGrowthYoY).toBeCloseTo(0, 10);
    expect(r.epsGrowthYoY).toBeCloseTo(0.25, 10);
  });

  it('beta, precio y fecha de la cotización', () => {
    const r = computeRatios(input);
    expect(r.beta).toBe(1.2);
    expect(r.price).toBe(10);
    expect(r.asOf).toBe('2026-12-07T15:00:00.000Z');
  });

  it('la capitalización de la fuente manda sobre precio × acciones', () => {
    const r = computeRatios({ ...input, marketCap: 2_000, sharesOutstanding: 50 });
    expect(r.ps).toBeCloseTo(2, 10);
    expect(r.pb).toBeCloseTo(2, 10);
    // Con las acciones de la fuente y sin capitalización: 10 × 50.
    expect(computeRatios({ ...input, sharesOutstanding: 50 }).ps).toBeCloseTo(0.5, 10);
  });

  it('sin precio: nada que dependa de la cotización', () => {
    const r = computeRatios({ ...input, price: null, asOf: null });
    expect(r.price).toBeNull();
    expect(r.asOf).toBeNull();
    for (const key of [
      'pe',
      'ps',
      'pb',
      'evEbitda',
      'freeCashFlowYield',
      'dividendYield',
    ] as const) {
      expect(r[key]).toBeNull();
    }
    // Lo que no necesita precio sí sale.
    expect(r.netMargin).toBeCloseTo(0.1, 10);
    expect(r.currentRatio).toBeCloseTo(2, 10);
    expect(r.roe).not.toBeNull();
    // Con la capitalización de la fuente, los múltiplos de capitalización salen aunque falte el precio.
    expect(computeRatios({ ...input, price: undefined, marketCap: 1_000 }).ps).toBeCloseTo(1, 10);
  });

  it('un precio inválido (cero, negativo, NaN) es como no tenerlo', () => {
    for (const price of [0, -5, Number.NaN]) {
      const r = computeRatios({ ...input, price });
      expect(r.price).toBeNull();
      expect(r.pe).toBeNull();
    }
  });

  it('nunca devuelve NaN ni infinito', () => {
    const zero = eightQuarters(() => ({
      income: { revenue: 0, netIncome: 0, epsDiluted: 0, grossProfit: 0 },
      balance: { equity: 0, totalCurrentLiabilities: 0, totalCurrentAssets: 0, totalAssets: 0 },
      cashflow: { dividendsPaid: 0 },
    }));
    const r = computeRatios({ annual: [], quarter: zero, price: 10, marketCap: 1_000 });
    for (const value of Object.values(r)) {
      expect(value === null || typeof value === 'string' || Number.isFinite(value)).toBe(true);
    }
    expect(r.netMargin).toBeNull();
    expect(r.currentRatio).toBeNull();
    expect(r.pe).toBeNull();
  });
});

describe('computeRatios: casos que dan null', () => {
  const quarter = (spec: (i: number) => RowSpec) => eightQuarters(spec);
  const healthy = (i: number): RowSpec => ({
    income: { revenue: 250, netIncome: 25, epsDiluted: 0.25, operatingIncome: 40 },
    cashflow: { depreciationAmortization: 10, operatingCashFlow: 30, capex: 10, dividendsPaid: 5 },
    balance: BASE_BALANCE,
    ...(i < 0 ? {} : {}),
  });

  it('P/E solo con BPA positivo', () => {
    const loss = quarter((i) => ({
      ...healthy(i),
      income: { revenue: 250, netIncome: -5, epsDiluted: -0.05 },
    }));
    expect(computeRatios({ annual: [], quarter: loss, price: 10 }).pe).toBeNull();
    const zero = quarter((i) => ({
      ...healthy(i),
      income: { revenue: 250, netIncome: 0, epsDiluted: 0 },
    }));
    expect(computeRatios({ annual: [], quarter: zero, price: 10 }).pe).toBeNull();
    // Sin BPA diluido, el básico.
    const basic = quarter((i) => ({
      ...healthy(i),
      income: { revenue: 250, netIncome: 25, epsBasic: 0.25 },
    }));
    expect(computeRatios({ annual: [], quarter: basic, price: 10 }).pe).toBeCloseTo(10, 10);
  });

  it('patrimonio negativo: P/B, ROE y deuda/patrimonio son null', () => {
    const negative = quarter((i) => ({
      ...healthy(i),
      balance: { ...BASE_BALANCE, equity: -100 },
    }));
    const r = computeRatios({ annual: [], quarter: negative, price: 10 });
    expect(r.pb).toBeNull();
    expect(r.roe).toBeNull();
    expect(r.debtToEquity).toBeNull();
    // El resto sigue.
    expect(r.pe).not.toBeNull();
    expect(r.currentRatio).not.toBeNull();
    expect(r.roa).not.toBeNull();
  });

  it('EV/EBITDA es null sin deuda, sin efectivo, sin D&A o con EBITDA negativo', () => {
    const base = computeRatios({ annual: [], quarter: quarter(healthy), price: 10 });
    expect(base.evEbitda).not.toBeNull();
    const without = (override: Partial<BalanceValues>, income?: Partial<IncomeValues>) =>
      computeRatios({
        annual: [],
        quarter: quarter((i) => ({
          ...healthy(i),
          balance: { ...BASE_BALANCE, ...override },
          income: { ...healthy(i).income, ...income },
        })),
        price: 10,
      }).evEbitda;
    expect(without({ longTermDebt: null })).toBeNull();
    expect(without({ cash: null })).toBeNull();
    expect(without({}, { operatingIncome: null })).toBeNull();
    expect(without({}, { operatingIncome: -500 })).toBeNull();
  });

  it('sin inversiones a corto plazo, el EV solo resta el efectivo', () => {
    const rows = quarter((i) => ({
      ...healthy(i),
      balance: { ...BASE_BALANCE, shortTermInvestments: null },
    }));
    const r = computeRatios({ annual: [], quarter: rows, price: 10 });
    // EV = 1 000 + 400 − 200 = 1 200; EBITDA = 4 × 50 = 200.
    expect(r.evEbitda).toBeCloseTo(6, 10);
  });

  it('pago de dividendo con utilidad neta negativa es null', () => {
    const rows = quarter((i) => ({
      ...healthy(i),
      income: { revenue: 250, netIncome: -10, epsDiluted: -0.1 },
    }));
    expect(computeRatios({ annual: [], quarter: rows, price: 10 }).payoutRatio).toBeNull();
  });

  it('el crecimiento del BPA es null si el del año anterior no era positivo', () => {
    const rows = quarter((i) => ({
      ...healthy(i),
      income: { revenue: 250, netIncome: 25, epsDiluted: i < 4 ? 0.25 : -0.1 },
    }));
    const r = computeRatios({ annual: [], quarter: rows, price: 10 });
    expect(r.epsGrowthYoY).toBeNull();
    expect(r.revenueGrowthYoY).toBeCloseTo(0, 10);
  });

  it('sin estados no hay ratios, pero sí el precio y la beta que se dieron', () => {
    const r = computeRatios({ annual: [], quarter: [], price: 10, beta: 0.8 });
    expect(r.pe).toBeNull();
    expect(r.ps).toBeNull();
    expect(r.price).toBe(10);
    expect(r.beta).toBe(0.8);
  });

  it('base anual cuando faltan trimestres: ROE con el promedio de los dos últimos años', () => {
    const annual = [
      makeRow('annual', '2026-12-31', 2026, 'FY', {
        income: { revenue: 1_000, netIncome: 100, epsDiluted: 1 },
        balance: { equity: 1_200, totalAssets: 2_400 },
      }),
      makeRow('annual', '2025-12-31', 2025, 'FY', {
        income: { revenue: 800, netIncome: 80, epsDiluted: 0.8 },
        balance: { equity: 1_000, totalAssets: 2_000 },
      }),
    ];
    const r = computeRatios({ annual, quarter: [], price: 20, marketCap: 2_000 });
    expect(r.pe).toBeCloseTo(20, 10);
    expect(r.ps).toBeCloseTo(2, 10);
    expect(r.pb).toBeCloseTo(2_000 / 1_200, 10);
    expect(r.roe).toBeCloseTo(100 / 1_100, 10);
    expect(r.roa).toBeCloseTo(100 / 2_200, 10);
    expect(r.revenueGrowthYoY).toBeCloseTo(0.25, 10);
    expect(r.epsGrowthYoY).toBeCloseTo(0.25, 10);
  });

  it('no compara un TTM de trimestres con uno anual para el crecimiento', () => {
    const annual = [
      makeRow('annual', '2026-12-31', 2026, 'FY', { income: { revenue: 1_000, epsDiluted: 1 } }),
      makeRow('annual', '2025-12-31', 2025, 'FY', { income: { revenue: 800, epsDiluted: 0.8 } }),
    ];
    // Solo hay 5 trimestres: TTM de trimestres, pero no el de un año antes.
    const rows = eightQuarters(() => ({ income: { revenue: 250, epsDiluted: 0.25 } })).slice(0, 5);
    const r = computeRatios({ annual, quarter: rows, price: 10 });
    expect(r.revenueGrowthYoY).toBeNull();
    expect(r.epsGrowthYoY).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// AAPL y RIVN frente a las métricas de Finnhub
// ---------------------------------------------------------------------------------------------

type Metric = Record<string, number | null>;

/** Ratios con los datos de Finnhub (perfil) como precio y capitalización, igual que en producción. */
function ratiosWithFinnhubQuote(symbol: 'AAPL' | 'RIVN') {
  const { annual, quarter } = normalizeFixture(symbol);
  const profile = fixture('finnhub', `profile2_${symbol}`);
  const metrics = fixture<{ metric: Metric }>('finnhub', `metric_${symbol}`).metric;
  const marketCap = profile.marketCapitalization * 1_000_000;
  const shares = profile.shareOutstanding * 1_000_000;
  const ratios = computeRatios({
    annual,
    quarter,
    price: marketCap / shares,
    marketCap,
    sharesOutstanding: shares,
    beta: metrics.beta,
  });
  return { ratios, metrics, annual, quarter };
}

/** Diferencia relativa de `value` frente a la referencia. */
function diff(value: number | null, reference: number | null | undefined): number {
  if (value === null || reference === null || reference === undefined) return Number.NaN;
  return (value - reference) / Math.abs(reference);
}

describe('AAPL: ratios TTM frente a las métricas de Finnhub', () => {
  const { ratios, metrics, annual, quarter } = ratiosWithFinnhubQuote('AAPL');

  it('el TTM es la suma de los 4 trimestres de 2026', () => {
    const ttm = computeTtm(annual, quarter);
    expect(ttm?.basis).toBe('quarters');
    expect(ttm?.rows.map((r) => r.fiscalPeriod)).toEqual(['Q4', 'Q3', 'Q2', 'Q1']);
    expect(ttm?.income.revenue).toBe(478_834_000_000);
    expect(ttm?.income.netIncome).toBe(132_175_000_000);
    expect(ttm?.cashflow.freeCashFlow).toBe(145_097_000_000 - 9_041_000_000);
  });

  it('BPA TTM (suma de los 4 BPA trimestrales) a menos del 1 % de Finnhub', () => {
    const eps = computeTtm(annual, quarter)?.income.epsDiluted as number;
    expect(Math.abs(diff(eps, metrics.epsTTM))).toBeLessThan(0.01);
  });

  it('márgenes TTM iguales a los de Finnhub (en porcentaje)', () => {
    expect(ratios.grossMargin).toBeCloseTo((metrics.grossMarginTTM as number) / 100, 3);
    expect(ratios.operatingMargin).toBeCloseTo((metrics.operatingMarginTTM as number) / 100, 3);
    expect(ratios.netMargin).toBeCloseTo((metrics.netProfitMarginTTM as number) / 100, 3);
  });

  it('ROE y ROA (promedio de los 4 cierres trimestrales) igual que Finnhub', () => {
    expect(Math.abs(diff(ratios.roe, (metrics.roeTTM as number) / 100))).toBeLessThan(0.005);
    expect(Math.abs(diff(ratios.roa, (metrics.roaTTM as number) / 100))).toBeLessThan(0.005);
  });

  it('liquidez y deuda total sobre capital, iguales a Finnhub', () => {
    expect(ratios.currentRatio).toBeCloseTo(metrics.currentRatioQuarterly as number, 3);
    // Deuda total = largo plazo (68 208 M) + corto plazo (11 903 M): 0.7147 en Finnhub también.
    expect(ratios.debtToEquity).toBeCloseTo(metrics['totalDebt/totalEquityQuarterly'] as number, 3);
    // Y la parte de largo plazo sola es su `longTermDebt/equity`.
    const latest = quarter[0] as FinancialStatementRow;
    expect((latest.balance.longTermDebt as number) / (latest.balance.equity as number)).toBeCloseTo(
      metrics['longTermDebt/equityQuarterly'] as number,
      3,
    );
  });

  it('múltiplos: P/S y P/B exactos; P/E y EV/EBITDA a menos del 1,5 %', () => {
    expect(Math.abs(diff(ratios.ps, metrics.psTTM))).toBeLessThan(0.001);
    expect(Math.abs(diff(ratios.pb, metrics.pb))).toBeLessThan(0.001);
    // El P/E de Finnhub usa un precio ligeramente distinto (el de las métricas, no el del perfil).
    expect(Math.abs(diff(ratios.pe, metrics.peTTM))).toBeLessThan(0.015);
    expect(Math.abs(diff(ratios.evEbitda, metrics.evEbitdaTTM))).toBeLessThan(0.015);
  });

  it('rendimiento del flujo de caja libre, pago y crecimientos', () => {
    expect(
      Math.abs(diff(ratios.freeCashFlowYield, 1 / (metrics.pfcfShareTTM as number))),
    ).toBeLessThan(0.005);
    expect(
      Math.abs(diff(ratios.payoutRatio, (metrics.payoutRatioTTM as number) / 100)),
    ).toBeLessThan(0.005);
    expect(
      Math.abs(diff(ratios.revenueGrowthYoY, (metrics.revenueGrowthTTMYoy as number) / 100)),
    ).toBeLessThan(0.005);
    expect(
      Math.abs(diff(ratios.epsGrowthYoY, (metrics.epsGrowthTTMYoy as number) / 100)),
    ).toBeLessThan(0.02);
  });

  it('rendimiento por dividendo: igual que el TTM de Finnhub', () => {
    expect(
      Math.abs(diff(ratios.dividendYield, (metrics.currentDividendYieldTTM as number) / 100)),
    ).toBeLessThan(0.02);
  });

  it('el EV/EBITDA se acerca a Finnhub con la deuda corriente (-0,64 % antes, -0,40 % ahora)', () => {
    expect(Math.abs(diff(ratios.evEbitda, metrics.evEbitdaTTM))).toBeLessThan(0.005);
  });

  it('diferencias mayores del 5 % por definición, no por error', () => {
    // Rendimiento por dividendo "indicado anual": en estos datos de Finnhub (0.505 %) no es
    // coherente con su propio dividendo indicado de 1.08 por acción (0.31 % del precio).
    expect(
      diff(ratios.dividendYield, (metrics.dividendYieldIndicatedAnnual as number) / 100),
    ).toBeLessThan(-0.3);
    expect(
      (metrics.dividendIndicatedAnnual as number) / (metrics.marketCapitalization as number),
    ).toBeLessThan(1);
  });

  it('beta de la fuente', () => {
    expect(ratios.beta).toBeCloseTo(1.0963848, 6);
  });
});

describe('RIVN: ratios TTM frente a las métricas de Finnhub', () => {
  const { ratios, metrics, annual, quarter } = ratiosWithFinnhubQuote('RIVN');

  it('empresa con pérdidas: márgenes negativos y múltiplos de ganancias en null', () => {
    expect(ratios.pe).toBeNull();
    expect(ratios.evEbitda).toBeNull();
    expect(ratios.epsGrowthYoY).toBeNull();
    expect(ratios.payoutRatio).toBeNull();
    expect(ratios.dividendYield).toBeNull();
    expect(ratios.operatingMargin as number).toBeLessThan(0);
    expect(ratios.netMargin as number).toBeLessThan(0);
    expect(ratios.roe as number).toBeLessThan(0);
  });

  it('márgenes, liquidez, P/S y crecimiento de ingresos iguales a Finnhub', () => {
    expect(ratios.grossMargin).toBeCloseTo((metrics.grossMarginTTM as number) / 100, 3);
    expect(ratios.operatingMargin).toBeCloseTo((metrics.operatingMarginTTM as number) / 100, 3);
    expect(ratios.netMargin).toBeCloseTo((metrics.netProfitMarginTTM as number) / 100, 3);
    expect(ratios.currentRatio).toBeCloseTo(metrics.currentRatioQuarterly as number, 3);
    expect(Math.abs(diff(ratios.ps, metrics.psTTM))).toBeLessThan(0.001);
    expect(
      Math.abs(diff(ratios.revenueGrowthYoY, (metrics.revenueGrowthTTMYoy as number) / 100)),
    ).toBeLessThan(0.005);
  });

  it('BPA TTM, ROE, ROA y deuda: a menos del 1 % (BPA y ROA) o del 5 % de Finnhub', () => {
    const eps = computeTtm(annual, quarter)?.income.epsDiluted as number;
    expect(Math.abs(diff(eps, metrics.epsTTM))).toBeLessThan(0.01);
    expect(Math.abs(diff(ratios.roa, (metrics.roaTTM as number) / 100))).toBeLessThan(0.01);
    expect(Math.abs(diff(ratios.roe, (metrics.roeTTM as number) / 100))).toBeLessThan(0.05);
    expect(
      Math.abs(diff(ratios.debtToEquity, metrics['longTermDebt/equityQuarterly'])),
    ).toBeLessThan(0.05);
    expect(Math.abs(diff(ratios.pb, metrics.pb))).toBeLessThan(0.05);
  });

  it('el flujo de caja libre es negativo (Finnhub no da P/FCF en ese caso)', () => {
    expect(ratios.freeCashFlowYield as number).toBeLessThan(0);
    expect(metrics.pfcfShareTTM ?? null).toBeNull();
  });
});

describe('Deuda total en los ratios', () => {
  const rows = (balance: Partial<BalanceValues>) =>
    eightQuarters((i) => ({
      income: { revenue: 250, operatingIncome: 50, netIncome: 25, epsDiluted: 0.25 },
      cashflow: { depreciationAmortization: 10 },
      balance: i === 0 ? { ...BASE_BALANCE, longTermDebt: null, ...balance } : { equity: 900 },
    }));

  it('totalDebt suma el corto y el largo plazo', () => {
    expect(totalDebt({ shortTermDebt: 100, longTermDebt: 400 })).toBe(500);
    expect(totalDebt({ shortTermDebt: 0, longTermDebt: 400 })).toBe(400);
  });

  it('si solo existe una de las dos partes, esa; si ninguna, null (no 0)', () => {
    expect(totalDebt({ shortTermDebt: 100, longTermDebt: null })).toBe(100);
    expect(totalDebt({ shortTermDebt: null, longTermDebt: 400 })).toBe(400);
    expect(totalDebt({ shortTermDebt: null, longTermDebt: null })).toBeNull();
  });

  it('deuda/patrimonio con las dos partes', () => {
    const r = computeRatios({
      annual: [],
      quarter: rows({ shortTermDebt: 100, longTermDebt: 400 }),
      price: 10,
    });
    expect(r.debtToEquity).toBeCloseTo(0.5, 10);
  });

  it('deuda/patrimonio con solo una de las partes', () => {
    const only = (balance: Partial<BalanceValues>) =>
      computeRatios({ annual: [], quarter: rows(balance), price: 10 }).debtToEquity;
    expect(only({ shortTermDebt: 100 })).toBeCloseTo(0.1, 10);
    expect(only({ longTermDebt: 400 })).toBeCloseTo(0.4, 10);
    expect(only({})).toBeNull();
  });

  it('el EV usa la deuda total', () => {
    // EV = 1 000 + (100 + 400) − (200 + 50) = 1 250; EBITDA = 4 × 60 = 240.
    const r = computeRatios({
      annual: [],
      quarter: rows({ shortTermDebt: 100, longTermDebt: 400 }),
      price: 10,
    });
    expect(r.evEbitda).toBeCloseTo(1_250 / 240, 10);
    // Solo deuda a corto plazo: EV = 1 000 + 100 − 250.
    const short = computeRatios({ annual: [], quarter: rows({ shortTermDebt: 100 }), price: 10 });
    expect(short.evEbitda).toBeCloseTo(850 / 240, 10);
    // Sin ninguna deuda declarada, el EV no se puede calcular.
    expect(computeRatios({ annual: [], quarter: rows({}), price: 10 }).evEbitda).toBeNull();
  });

  it('el histórico también usa la deuda total', () => {
    const history = computeRatiosHistory(
      [
        makeRow('annual', '2026-12-31', 2026, 'FY', {
          balance: { equity: 1_000, shortTermDebt: 100, longTermDebt: 400 },
        }),
        makeRow('annual', '2025-12-31', 2025, 'FY', {
          balance: { equity: 1_000, shortTermDebt: 100 },
        }),
        makeRow('annual', '2024-12-31', 2024, 'FY', { balance: { equity: 1_000 } }),
      ],
      'annual',
    );
    expect(history.map((h) => h.debtToEquity)).toEqual([0.5, 0.1, null]);
  });

  it('patrimonio negativo: deuda/patrimonio sigue siendo null', () => {
    const r = computeRatios({
      annual: [],
      quarter: rows({ shortTermDebt: 100, longTermDebt: 400, equity: -10 }),
      price: 10,
    });
    expect(r.debtToEquity).toBeNull();
  });

  it('JPM (banco): sale un número, pero no significa lo mismo que en una empresa industrial', () => {
    const { annual, quarter } = normalizeFixture('JPM');
    const r = computeRatios({ annual, quarter, price: 300, marketCap: 800_000_000_000 });
    // (64 776 + 435 206 M de deuda del balance) / 362 438 M de capital en 2025; el último trimestre,
    // (71 339 + 460 160) / 372 368 = 1.43. Los depósitos (la financiación principal) no cuentan.
    expect(r.debtToEquity).toBeCloseTo((71_339 + 460_160) / 372_368, 3);
    // Sin utilidad operativa, el EV/EBITDA de un banco no se calcula.
    expect(r.evEbitda).toBeNull();
  });
});

describe('ROE sin sentido con un capital contable que cambia de signo', () => {
  const quarters = (equities: number[]) =>
    eightQuarters((i) => ({
      income: { revenue: 100, netIncome: 25 },
      balance: { equity: equities[i] ?? 500, totalAssets: 1_000 },
    }));

  it('si algún capital del promedio no es positivo, el ROE es null', () => {
    // Los 4 cierres del TTM: 120, 100, 50 y -60 (el último ya recuperado, el más antiguo negativo).
    const rows = quarters([120, 100, 50, -60]);
    const r = computeRatios({ annual: [], quarter: rows, price: 10 });
    expect(r.roe).toBeNull();
    // El último capital es positivo y el ROA no depende del signo del capital contable.
    expect(r.roa).not.toBeNull();
  });

  it('con los cuatro capitales positivos, el ROE sale como siempre', () => {
    const r = computeRatios({ annual: [], quarter: quarters([120, 100, 50, 10]), price: 10 });
    expect(r.roe).toBeCloseTo(100 / ((120 + 100 + 50 + 10) / 4), 10);
  });

  it('en base anual, un año anterior con capital negativo anula el ROE', () => {
    const annual = [
      makeRow('annual', '2026-12-31', 2026, 'FY', {
        income: { revenue: 1_000, netIncome: 100 },
        balance: { equity: 20, totalAssets: 500 },
      }),
      makeRow('annual', '2025-12-31', 2025, 'FY', {
        income: { revenue: 800, netIncome: 50 },
        balance: { equity: -60, totalAssets: 400 },
      }),
    ];
    // Antes: 100 / ((20 - 60) / 2) daba un ROE negativo sin sentido (o enorme con otras cifras).
    expect(computeRatios({ annual, quarter: [], price: 10 }).roe).toBeNull();
  });

  it('el histórico anual y trimestral también', () => {
    const annual = [
      makeRow('annual', '2018-12-31', 2018, 'FY', {
        income: { revenue: 6_475, netIncome: 337 },
        balance: { equity: 187, totalAssets: 3_000 },
      }),
      makeRow('annual', '2017-12-31', 2017, 'FY', {
        income: { revenue: 5_330, netIncome: -33 },
        balance: { equity: -60, totalAssets: 3_500 },
      }),
      makeRow('annual', '2016-12-31', 2016, 'FY', {
        income: { revenue: 4_272, netIncome: -497 },
        balance: { equity: 530, totalAssets: 3_100 },
      }),
    ];
    const history = computeRatiosHistory(annual, 'annual');
    // 2018: promedia 187 con -60; 2017: el propio capital es negativo; 2016: sin año anterior en la lista.
    expect(history.map((h) => h.roe)).toEqual([null, null, -497 / 530]);
    // El ROA no depende del signo del capital contable.
    expect(history[0]?.roa).toBeCloseTo(337 / ((3_000 + 3_500) / 2), 10);

    const quarterly = computeRatiosHistory(quarters([120, 100, 50, -60, 70, 80]), 'quarter');
    expect(quarterly.slice(0, 4).map((h) => h.roe)).toEqual([null, null, null, null]);
    // Desde el quinto trimestre los cuatro capitales son positivos; el sexto ya no tiene 4 detrás.
    expect(quarterly[4]?.roe).not.toBeNull();
    expect(quarterly[5]?.roe).toBeNull();
  });
});

describe('Margen bruto sin utilidad bruta declarada', () => {
  const rows = (income: Partial<IncomeValues>) =>
    eightQuarters(() => ({ income: { revenue: 250, ...income } }));

  it('si falta la utilidad bruta pero está el costo de ventas: (ingresos − costo) / ingresos', () => {
    const r = computeRatios({ annual: [], quarter: rows({ costOfRevenue: 150 }), price: 10 });
    expect(r.grossMargin).toBeCloseTo(0.4, 10);
  });

  it('la utilidad bruta declarada manda sobre el costo de ventas', () => {
    const r = computeRatios({
      annual: [],
      quarter: rows({ grossProfit: 125, costOfRevenue: 150 }),
      price: 10,
    });
    expect(r.grossMargin).toBeCloseTo(0.5, 10);
  });

  it('sin ninguna de las dos, null', () => {
    expect(computeRatios({ annual: [], quarter: rows({}), price: 10 }).grossMargin).toBeNull();
  });

  it('el histórico usa la misma regla', () => {
    const [point] = computeRatiosHistory(rows({ costOfRevenue: 100 }), 'quarter');
    expect(point?.grossMargin).toBeCloseTo(0.6, 10);
  });

  it('Walmart (no declara utilidad bruta): 25,3 % frente al 24,9 % de Finnhub', () => {
    const { annual, quarter } = normalizeFixture('WMT');
    const r = computeRatios({ annual, quarter, price: 123.51 });
    expect(r.grossMargin).toBeCloseTo(0.2532, 3);
    expect(computeRatiosHistory(annual, 'annual')[0]?.grossMargin).toBeCloseTo(
      (713_163 - 535_395) / 713_163,
      6,
    );
  });
});

describe('computeRatiosHistory', () => {
  const { annual, quarter } = normalizeFixture('AAPL');

  it('anual: márgenes del año y ROE sobre el promedio del cierre del año y del anterior', () => {
    const history = computeRatiosHistory(annual, 'annual');
    expect(history).toHaveLength(annual.length);
    expect(history.map((h) => h.periodEnd)).toEqual(annual.map((r) => r.periodEnd));
    const latest = history[0];
    expect(latest?.fiscalYear).toBe(2026);
    expect(latest?.fiscalPeriod).toBe('FY');
    expect(latest?.grossMargin).toBeCloseTo(233_602 / 478_834, 6);
    expect(latest?.netMargin).toBeCloseTo(132_175 / 478_834, 6);
    expect(latest?.roe).toBeCloseTo(132_175 / ((112_093 + 73_733) / 2), 6);
    expect(latest?.roa).toBeCloseTo(132_175 / ((404_548 + 359_241) / 2), 6);
    expect(latest?.debtToEquity).toBeCloseTo((68_208 + 11_903) / 112_093, 6);
    expect(latest?.currentRatio).toBeCloseTo(173_857 / 169_915, 6);
  });

  it('anual: el año más antiguo usa solo su cierre', () => {
    const history = computeRatiosHistory(annual, 'annual');
    const oldest = history[history.length - 1];
    const row = annual[annual.length - 1] as FinancialStatementRow;
    expect(oldest?.roe).toBeCloseTo(
      (row.income.netIncome as number) / (row.balance.equity as number),
      6,
    );
  });

  it('trimestral: márgenes del trimestre y ROE/ROA con los 4 trimestres que terminan en él', () => {
    const history = computeRatiosHistory(quarter, 'quarter');
    expect(history[0]?.periodEnd).toBe('2026-09-26');
    expect(history[0]?.netMargin).toBeCloseTo(30_711 / 114_477, 6);
    // Los últimos tres trimestres no tienen 4 trimestres detrás: null.
    expect(history.slice(-3).map((h) => h.roe)).toEqual([null, null, null]);
    expect(history[history.length - 4]?.roe).not.toBeNull();
  });

  it('el último ROE trimestral coincide con el ROE TTM de computeRatios', () => {
    const history = computeRatiosHistory(quarter, 'quarter');
    const ratios = computeRatios({ annual, quarter, price: 300 });
    expect(history[0]?.roe).toBeCloseTo(ratios.roe as number, 10);
    expect(history[0]?.roa).toBeCloseTo(ratios.roa as number, 10);
    expect(history[0]?.debtToEquity).toBeCloseTo(ratios.debtToEquity as number, 10);
    expect(history[0]?.currentRatio).toBeCloseTo(ratios.currentRatio as number, 10);
  });

  it('no usa la cotización: el resultado solo depende de los estados', () => {
    expect(Object.keys(computeRatiosHistory(annual, 'annual')[0] ?? {}).sort()).toEqual([
      'currentRatio',
      'debtToEquity',
      'fiscalPeriod',
      'fiscalYear',
      'grossMargin',
      'netMargin',
      'operatingMargin',
      'periodEnd',
      'roa',
      'roe',
    ]);
  });

  it('con patrimonio negativo, ROE y deuda/capital son null', () => {
    const rows = [
      makeRow('annual', '2026-12-31', 2026, 'FY', {
        income: { revenue: 100, netIncome: 10 },
        balance: { equity: -50, totalAssets: 500, longTermDebt: 100 },
      }),
    ];
    const [point] = computeRatiosHistory(rows, 'annual');
    expect(point?.roe).toBeNull();
    expect(point?.debtToEquity).toBeNull();
    expect(point?.roa).toBeCloseTo(0.02, 10);
    expect(point?.netMargin).toBeCloseTo(0.1, 10);
  });

  it('una lista vacía da una lista vacía', () => {
    expect(computeRatiosHistory([], 'annual')).toEqual([]);
  });
});
