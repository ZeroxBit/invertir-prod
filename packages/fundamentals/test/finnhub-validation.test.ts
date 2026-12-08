import { describe, expect, it } from 'vitest';

import type { FinancialStatementRow, FundamentalRatios } from '@invertir/shared';

import {
  computeRatios,
  computeTtm,
  totalDebt,
  type NormalizedStatementRow,
  type TtmFigures,
} from '../src';
import { fixture, normalizeFixture, secFacts } from './helpers';

/**
 * Validación sistemática de los estados normalizados y los ratios TTM contra las métricas de
 * Finnhub (`/stock/metric`) de 12 empresas: AAPL, MSFT, NVDA, AMD, WMT, KO, ACN, XOM, PFE, T, CAT y
 * RIVN, con capturas reales del 7 de diciembre de 2026.
 *
 * Regla: toda diferencia mayor del 5 % (o un `null` nuestro donde Finnhub tiene dato) debe estar en
 * `EXCEPTIONS` con su causa, y el test comprueba que la diferencia sigue donde se documentó y, cuando
 * se puede, la explicación con cifras. Una diferencia nueva que no esté explicada hace fallar el
 * test: o es un error nuestro (se arregla) o una definición distinta (se documenta). Las fórmulas
 * no se ajustan para que cuadren.
 *
 * Para imprimir la tabla completa: `PRINT_VALIDATION_TABLE=1 pnpm test finnhub-validation`.
 */

const SYMBOLS = [
  'AAPL',
  'MSFT',
  'NVDA',
  'AMD',
  'WMT',
  'KO',
  'ACN',
  'XOM',
  'PFE',
  'T',
  'CAT',
  'RIVN',
] as const;
type Symbol = (typeof SYMBOLS)[number];

const TOLERANCE = 0.05;
const M = 1_000_000;

type Metrics = Record<string, number | string | null | undefined>;

interface FinnhubCapture {
  metric: Metrics;
  series: {
    annual: Record<string, { period: string; v: number }[]>;
    quarterly: Record<string, { period: string; v: number }[]>;
  };
}

interface Company {
  symbol: Symbol;
  annual: NormalizedStatementRow[];
  quarter: NormalizedStatementRow[];
  ttm: TtmFigures;
  finnhub: FinnhubCapture;
  metric: Metrics;
  /** Capitalización y acciones del perfil de Finnhub (unidades). */
  marketCap: number;
  shares: number;
  /** Ratios con el precio implícito del perfil (capitalización / acciones). */
  ratios: FundamentalRatios;
  /** Ratios con la capitalización de las propias métricas (misma foto de precio que ellas). */
  snapshot: FundamentalRatios;
}

function ratiosFor(
  annual: readonly FinancialStatementRow[],
  quarter: readonly FinancialStatementRow[],
  marketCap: number,
  shares: number,
): FundamentalRatios {
  return computeRatios({
    annual,
    quarter,
    price: marketCap / shares,
    marketCap,
    sharesOutstanding: shares,
  });
}

function load(symbol: Symbol): Company {
  const { annual, quarter } = normalizeFixture(symbol);
  const finnhub = fixture<FinnhubCapture>('finnhub', `metric_${symbol}`);
  const profile = fixture('finnhub', `profile2_${symbol}`);
  const marketCap = profile.marketCapitalization * M;
  const shares = profile.shareOutstanding * M;
  const metricCap = (finnhub.metric.marketCapitalization as number) * M;
  return {
    symbol,
    annual,
    quarter,
    ttm: computeTtm(annual, quarter) as TtmFigures,
    finnhub,
    metric: finnhub.metric,
    marketCap,
    shares,
    ratios: ratiosFor(annual, quarter, marketCap, shares),
    snapshot: ratiosFor(annual, quarter, metricCap, shares),
  };
}

const companies = Object.fromEntries(SYMBOLS.map((symbol) => [symbol, load(symbol)])) as Record<
  Symbol,
  Company
>;

const pct = (value: number | string | null | undefined): number | null =>
  typeof value === 'number' ? value / 100 : null;
const num = (value: number | string | null | undefined): number | null =>
  typeof value === 'number' ? value : null;

/** Los ratios que se comparan: nuestro valor y la métrica de Finnhub en nuestras unidades. */
const COMPARISONS: {
  key: string;
  ours: (c: Company) => number | null;
  finnhub: (c: Company) => number | null;
}[] = [
  {
    key: 'eps',
    ours: (c) => c.ttm.income.epsDiluted ?? c.ttm.income.epsBasic,
    finnhub: (c) => num(c.metric.epsTTM),
  },
  {
    key: 'grossMargin',
    ours: (c) => c.ratios.grossMargin,
    finnhub: (c) => pct(c.metric.grossMarginTTM),
  },
  {
    key: 'operatingMargin',
    ours: (c) => c.ratios.operatingMargin,
    finnhub: (c) => pct(c.metric.operatingMarginTTM),
  },
  {
    key: 'netMargin',
    ours: (c) => c.ratios.netMargin,
    finnhub: (c) => pct(c.metric.netProfitMarginTTM),
  },
  { key: 'roe', ours: (c) => c.ratios.roe, finnhub: (c) => pct(c.metric.roeTTM) },
  { key: 'roa', ours: (c) => c.ratios.roa, finnhub: (c) => pct(c.metric.roaTTM) },
  {
    key: 'currentRatio',
    ours: (c) => c.ratios.currentRatio,
    finnhub: (c) => num(c.metric.currentRatioQuarterly),
  },
  {
    key: 'debtToEquity',
    ours: (c) => c.ratios.debtToEquity,
    finnhub: (c) => num(c.metric['totalDebt/totalEquityQuarterly']),
  },
  { key: 'evEbitda', ours: (c) => c.ratios.evEbitda, finnhub: (c) => num(c.metric.evEbitdaTTM) },
  { key: 'pe', ours: (c) => c.ratios.pe, finnhub: (c) => num(c.metric.peTTM) },
  {
    key: 'revenueGrowth',
    ours: (c) => c.ratios.revenueGrowthYoY,
    finnhub: (c) => pct(c.metric.revenueGrowthTTMYoy),
  },
  { key: 'ps', ours: (c) => c.ratios.ps, finnhub: (c) => num(c.metric.psTTM) },
  { key: 'pb', ours: (c) => c.ratios.pb, finnhub: (c) => num(c.metric.pb) },
  {
    key: 'payout',
    ours: (c) => c.ratios.payoutRatio,
    finnhub: (c) => pct(c.metric.payoutRatioTTM),
  },
  {
    key: 'dividendYield',
    ours: (c) => c.ratios.dividendYield,
    finnhub: (c) => pct(c.metric.currentDividendYieldTTM),
  },
  {
    key: 'epsGrowth',
    ours: (c) => c.ratios.epsGrowthYoY,
    finnhub: (c) => pct(c.metric.epsGrowthTTMYoy),
  },
];

/** Diferencia relativa de nuestro valor frente al de Finnhub. */
function difference(ours: number | null, finnhub: number | null): number | null {
  if (ours === null || finnhub === null || finnhub === 0) return null;
  return (ours - finnhub) / Math.abs(finnhub);
}

/** Excepción documentada: la causa y dónde debe estar la diferencia. */
interface Exception {
  reason: string;
  /** `ours-null`: no tenemos el dato. Si no, la banda (diferencia relativa) en que debe seguir. */
  expect: 'ours-null' | { min: number; max: number };
}

/**
 * Todas las diferencias mayores del 5 % o `null` nuestros donde Finnhub tiene dato, explicadas. Las
 * explicaciones con cifras están en los tests de "Excepciones explicadas".
 */
const EXCEPTIONS: Partial<Record<`${Symbol}.${string}`, Exception>> = {
  // MSFT y WMT: Finnhub suma a la deuda los arrendamientos financieros; la deuda de la plataforma
  // es la financiera (corto + largo plazo), sin arrendamientos.
  'MSFT.debtToEquity': {
    reason: 'Finnhub suma 70 973 M de arrendamientos financieros a la deuda (35 481 M)',
    expect: { min: -0.7, max: -0.62 },
  },
  'MSFT.evEbitda': {
    reason: 'el EV de Finnhub incluye los arrendamientos financieros (70 973 M, un 2 % del EV)',
    expect: { min: -0.08, max: -0.045 },
  },
  'WMT.debtToEquity': {
    reason: 'Finnhub suma 6 832 M de arrendamientos financieros a la deuda',
    expect: { min: -0.13, max: -0.08 },
  },
  // AMD y ACN: el EBITDA de Finnhub suma una D&A distinta de la del flujo de efectivo.
  'AMD.evEbitda': {
    reason: 'Finnhub suma al EBIT solo 1 148 M de D&A: no incluye la amortización de adquisiciones',
    expect: { min: -0.21, max: -0.15 },
  },
  'ACN.evEbitda': {
    reason: 'la D&A de Finnhub (2 355 M) incluye la amortización de activos por arrendamiento',
    expect: { min: 0.06, max: 0.12 },
  },
  // Dividendos: Finnhub cuenta por fecha de pago y nosotros lo declarado.
  'KO.dividendYield': {
    reason: 'Finnhub suma 5 dividendos pagados en 12 meses (2.61); lo declarado son 4 (2.10)',
    expect: { min: -0.23, max: -0.16 },
  },
  'T.dividendYield': {
    reason: 'Finnhub suma 1.1442 pagados en 12 meses; lo declarado son 1.11',
    expect: { min: -0.08, max: -0.04 },
  },
  'ACN.dividendYield': {
    reason:
      'el 10-K de Accenture no declara el dividendo del año ni del T4: el TTM no se puede sumar',
    expect: 'ours-null',
  },
  'PFE.payout': {
    reason:
      'el payoutRatioTTM de Finnhub (82,6 %) no es dividendos / utilidad neta: es 1.72 / 2.083',
    expect: { min: 1.8, max: 2.1 },
  },
  // Precio de la foto de Finnhub distinto del del perfil.
  'XOM.pe': {
    reason: 'las métricas usan una capitalización de 688 133 M; el perfil, 763 793 M (+11 %)',
    expect: { min: 0.1, max: 0.17 },
  },
  'XOM.ps': {
    reason: 'idem (misma foto de precio distinta)',
    expect: { min: 0.06, max: 0.11 },
  },
  'XOM.pb': {
    reason: 'idem',
    expect: { min: 0.08, max: 0.14 },
  },
  'XOM.dividendYield': {
    reason: 'idem: con el precio de la foto de las métricas sale -2,8 %',
    expect: { min: -0.15, max: -0.1 },
  },
  'T.pe': {
    reason: 'el peTTM de Finnhub usa un precio de 22.01; el perfil, 22.90',
    expect: { min: 0.03, max: 0.08 },
  },
  // Datos que la empresa no presenta con conceptos estándar.
  'XOM.grossMargin': {
    reason: 'ExxonMobil no declara costo de ventas ni utilidad bruta',
    expect: 'ours-null',
  },
  'XOM.operatingMargin': {
    reason: 'ExxonMobil no declara utilidad operativa',
    expect: 'ours-null',
  },
  'XOM.evEbitda': {
    reason: 'sin utilidad operativa no hay EBITDA',
    expect: 'ours-null',
  },
  'PFE.operatingMargin': {
    reason: 'el estado de resultados de Pfizer no tiene línea de utilidad operativa',
    expect: 'ours-null',
  },
  'PFE.evEbitda': { reason: 'sin utilidad operativa no hay EBITDA', expect: 'ours-null' },
  'T.grossMargin': {
    reason: 'AT&T no declara costo de ventas ni utilidad bruta',
    expect: 'ours-null',
  },
  'CAT.debtToEquity': {
    reason: 'los 10-Q de Caterpillar no traen la deuda consolidada en companyfacts',
    expect: 'ours-null',
  },
  'CAT.evEbitda': { reason: 'sin deuda del último trimestre no hay EV', expect: 'ours-null' },
};

/** NVIDIA: Finnhub ya incluye un trimestre más que la SEC en companyfacts (ver test). */
const TIMING_SKIPPED: readonly Symbol[] = ['NVDA'];

function printTable() {
  const lines: string[] = [];
  for (const symbol of SYMBOLS) {
    const c = companies[symbol];
    const cells = COMPARISONS.map(({ key, ours, finnhub }) => {
      const d = difference(ours(c), finnhub(c));
      const o = ours(c);
      const f = finnhub(c);
      if (o === null && f === null) return `${key}: -`;
      if (o === null) return `${key}: NULL`;
      if (d === null) return `${key}: ${o.toFixed(4)} (Finnhub null)`;
      return `${key}: ${(d * 100).toFixed(1)}%`;
    });
    lines.push(`${symbol.padEnd(5)} ${c.ttm.basis} ${c.ttm.periodEnd} | ${cells.join(' | ')}`);
  }
  console.log(lines.join('\n'));
}

if (process.env.PRINT_VALIDATION_TABLE) printTable();

describe('TTM de las 12 empresas frente a las métricas de Finnhub', () => {
  for (const symbol of SYMBOLS) {
    describe(symbol, () => {
      const c = companies[symbol];
      const comparisons = TIMING_SKIPPED.includes(symbol) ? [] : COMPARISONS;
      if (TIMING_SKIPPED.includes(symbol)) {
        it('comparación omitida: Finnhub incluye un trimestre que la SEC aún no tiene (ver "Excepciones explicadas")', () => {
          expect(c.quarter[0]?.periodEnd).not.toBe(
            (c.finnhub.series.quarterly.eps ?? [])[0]?.period,
          );
        });
      }
      for (const { key, ours, finnhub } of comparisons) {
        const exception = EXCEPTIONS[`${symbol}.${key}`];
        it(
          exception
            ? `${key}: excepción documentada (${exception.reason})`
            : `${key}: dentro del 5 % o sin dato en ambos`,
          () => {
            const o = ours(c);
            const f = finnhub(c);
            if (exception) {
              if (exception.expect === 'ours-null') {
                expect(o).toBeNull();
                expect(f).not.toBeNull();
              } else {
                const d = difference(o, f) as number;
                expect(d).toBeGreaterThanOrEqual(exception.expect.min);
                expect(d).toBeLessThanOrEqual(exception.expect.max);
              }
              return;
            }
            if (f === null) return; // Finnhub sin dato: nada que comparar.
            // Un `null` nuestro donde Finnhub tiene dato debe estar documentado.
            expect(o, `${symbol}.${key}: Finnhub tiene ${f} y nosotros null`).not.toBeNull();
            const d = difference(o, f);
            if (d === null) {
              expect(o).toBeCloseTo(f, 2);
            } else {
              expect(Math.abs(d), `${symbol}.${key}: ${o} frente a ${f}`).toBeLessThanOrEqual(
                TOLERANCE,
              );
            }
          },
        );
      }
    });
  }

  it('todas las excepciones documentadas corresponden a una comparación que existe', () => {
    const keys = new Set(COMPARISONS.map((c) => c.key));
    for (const entry of Object.keys(EXCEPTIONS)) {
      const [symbol, key] = entry.split('.') as [Symbol, string];
      expect(SYMBOLS).toContain(symbol);
      expect(keys.has(key)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Series históricas de Finnhub por periodo
// ---------------------------------------------------------------------------------------------

type SeriesKey =
  | 'ebitda'
  | 'sgaToSale'
  | 'grossMargin'
  | 'operatingMargin'
  | 'netMargin'
  | 'currentRatio'
  | 'fcfMargin'
  | 'bookValue'
  | 'eps';

function oursFor(key: SeriesKey, row: FinancialStatementRow): number | null {
  const { income, balance, cashflow } = row;
  const revenue = income.revenue;
  const over = (value: number | null) => (value === null || !revenue ? null : value / revenue);
  switch (key) {
    case 'ebitda':
      return income.operatingIncome !== null && cashflow.depreciationAmortization !== null
        ? (income.operatingIncome + cashflow.depreciationAmortization) / M
        : null;
    case 'sgaToSale':
      return over(income.sellingGeneralAdmin);
    case 'grossMargin':
      return over(
        income.grossProfit ??
          (revenue !== null && income.costOfRevenue !== null
            ? revenue - income.costOfRevenue
            : null),
      );
    case 'operatingMargin':
      return over(income.operatingIncome);
    case 'netMargin':
      return over(income.netIncome);
    case 'currentRatio':
      return balance.totalCurrentAssets !== null && balance.totalCurrentLiabilities
        ? balance.totalCurrentAssets / balance.totalCurrentLiabilities
        : null;
    case 'fcfMargin':
      return over(cashflow.freeCashFlow);
    case 'bookValue':
      return balance.equity === null ? null : balance.equity / M;
    case 'eps':
      return income.epsDiluted;
  }
}

const SERIES_KEYS: SeriesKey[] = [
  'ebitda',
  'sgaToSale',
  'grossMargin',
  'operatingMargin',
  'netMargin',
  'currentRatio',
  'fcfMargin',
  'bookValue',
  'eps',
];

/** Series de Finnhub con diferencias mayores del 5 % explicadas (por empresa, clave y periodo). */
const SERIES_EXCEPTIONS: Partial<Record<`${Symbol}.${SeriesKey}`, string>> = {
  'MSFT.ebitda':
    'Finnhub reparte entre el T1 y el T2 del ejercicio 2026 un cargo de otra empresa (la suma de los dos coincide al 0,5 %)',
  'AMD.ebitda':
    'Finnhub suma ~290 M por trimestre de D&A y no la amortización de adquisiciones (ver TTM)',
  'ACN.ebitda': 'Finnhub incluye la amortización de activos por arrendamiento en la D&A (ver TTM)',
  'KO.operatingMargin':
    'Finnhub trata de otra forma parte de los "otros cargos operativos" (1 261 M en 2025)',
  'KO.ebitda': 'idem',
  'RIVN.ebitda': 'Finnhub suma ~290 M al año de D&A; el flujo de efectivo de Rivian declara 784 M',
  'RIVN.sgaToSale':
    'Finnhub resta ~60 M por trimestre de las ventas, generales y administración que declara Rivian (572 M en el T3)',
  'XOM.grossMargin': 'ExxonMobil no declara costo de ventas',
  'XOM.operatingMargin': 'ExxonMobil no declara utilidad operativa',
  'XOM.ebitda': 'sin utilidad operativa',
  'XOM.sgaToSale':
    'Finnhub incluye en SG&A otros gastos de ExxonMobil (8 000 M en el T3 frente a 2 677 M declarados)',
  'PFE.operatingMargin': 'Pfizer no declara utilidad operativa',
  'PFE.ebitda': 'sin utilidad operativa',
  'T.grossMargin': 'AT&T no declara costo de ventas',
  'WMT.grossMargin':
    'el T2 del ejercicio 2027 de Finnhub (24,6 %) rompe su propia serie (25,1 % a 25,3 % en los demás)',
};

describe('Series de Finnhub por periodo (últimos 4 trimestres y último año)', () => {
  const nearby = (series: { period: string; v: number }[] | undefined, periodEnd: string) => {
    const target = Date.parse(`${periodEnd}T00:00:00Z`);
    return series?.find(
      (entry) => Math.abs(Date.parse(`${entry.period}T00:00:00Z`) - target) <= 6 * 86_400_000,
    );
  };

  for (const symbol of SYMBOLS) {
    const c = companies[symbol];
    const rows: [string, NormalizedStatementRow, 'quarterly' | 'annual'][] = [
      ...c.quarter
        .slice(0, 4)
        .map((r): [string, NormalizedStatementRow, 'quarterly'] => [
          `${r.fiscalYear}${r.fiscalPeriod}`,
          r,
          'quarterly',
        ]),
      ...c.annual
        .slice(0, 1)
        .map((r): [string, NormalizedStatementRow, 'annual'] => [`${r.fiscalYear}FY`, r, 'annual']),
    ];
    for (const key of SERIES_KEYS) {
      const documented = SERIES_EXCEPTIONS[`${symbol}.${key}`];
      it(`${symbol} ${key}${documented ? `: excepción (${documented})` : ''}`, () => {
        let compared = 0;
        const failures: string[] = [];
        for (const [label, row, group] of rows) {
          const entry = nearby(c.finnhub.series[group][key], row.periodEnd);
          if (!entry) continue;
          const o = oursFor(key, row);
          // Los BPA pequeños se comparan con el redondeo a centavos que usan las empresas.
          const tolerance =
            key === 'eps'
              ? Math.max(TOLERANCE * Math.abs(entry.v), 0.011)
              : TOLERANCE * Math.abs(entry.v);
          compared++;
          if (o === null || Math.abs(o - entry.v) > tolerance) {
            failures.push(`${label}: ${o === null ? 'null' : o.toFixed(4)} frente a ${entry.v}`);
          }
        }
        if (documented) {
          // La excepción debe seguir ocurriendo (si se arregla, hay que quitarla de la lista).
          expect(failures.length).toBeGreaterThan(0);
        } else {
          expect(failures, `${symbol} ${key}: ${compared} periodos comparados`).toEqual([]);
          // Finnhub no trae el flujo de caja libre trimestral de todas las empresas.
          if (key !== 'fcfMargin') expect(compared).toBeGreaterThan(0);
        }
      });
    }
  }
});

// ---------------------------------------------------------------------------------------------
// Excepciones explicadas
// ---------------------------------------------------------------------------------------------

describe('Excepciones explicadas', () => {
  /** Valor de un concepto puntual del último cierre trimestral, de los hechos recortados. */
  function latestInstant(symbol: string, concept: string, end: string): number | undefined {
    const facts = secFacts(symbol).facts?.['us-gaap']?.[concept]?.units?.USD ?? [];
    return facts
      .filter((f) => f.end === end && f.start === undefined)
      .sort((a, b) => (b.filed ?? '').localeCompare(a.filed ?? ''))[0]?.val;
  }

  it('NVDA: Finnhub ya incluye el trimestre cerrado el 2026-10-25; la SEC (companyfacts) llega al 2026-07-26', () => {
    const c = companies.NVDA;
    expect(c.quarter[0]?.periodEnd).toBe('2026-07-26');
    const finnhubLatest = (c.finnhub.series.quarterly.eps ?? [])[0]?.period;
    expect(finnhubLatest).toBe('2026-10-25');
    // Con su propio último trimestre en común, los datos coinciden: ver las series por periodo.
    const common = (c.finnhub.series.quarterly.eps ?? []).find((e) => e.period === '2026-07-26');
    expect(common?.v).toBeCloseTo(c.quarter[0]?.income.epsDiluted as number, 2);
  });

  it('MSFT: deuda + arrendamientos financieros sobre capital = el 0.2263 de Finnhub', () => {
    const c = companies.MSFT;
    const row = c.quarter[0] as NormalizedStatementRow;
    const leases = latestInstant('MSFT', 'FinanceLeaseLiability', row.periodEnd) as number;
    expect(leases).toBe(70_973 * M);
    const withLeases =
      ((totalDebt(row.balance) as number) + leases) / (row.balance.equity as number);
    expect(
      Math.abs(withLeases - (c.metric['totalDebt/totalEquityQuarterly'] as number)),
    ).toBeLessThan(0.002);
    // La partida de largo plazo sola coincide con `longTermDebt/equity` de Finnhub.
    expect((row.balance.longTermDebt as number) / (row.balance.equity as number)).toBeCloseTo(
      c.metric['longTermDebt/equityQuarterly'] as number,
      3,
    );
  });

  it('WMT: deuda + arrendamientos financieros sobre capital = el 0.6415 de Finnhub', () => {
    const c = companies.WMT;
    const row = c.quarter[0] as NormalizedStatementRow;
    const leases =
      (latestInstant('WMT', 'FinanceLeaseLiabilityCurrent', row.periodEnd) as number) +
      (latestInstant('WMT', 'FinanceLeaseLiabilityNoncurrent', row.periodEnd) as number);
    expect(leases).toBe(6_832 * M);
    const withLeases =
      ((totalDebt(row.balance) as number) + leases) / (row.balance.equity as number);
    expect(
      Math.abs(withLeases - (c.metric['totalDebt/totalEquityQuarterly'] as number)),
    ).toBeLessThan(0.002);
  });

  it('MSFT: con los arrendamientos en el EV, el EV/EBITDA queda a menos del 5 % de Finnhub', () => {
    const c = companies.MSFT;
    const row = c.quarter[0] as NormalizedStatementRow;
    const leases = latestInstant('MSFT', 'FinanceLeaseLiability', row.periodEnd) as number;
    const ebitda =
      (c.ttm.income.operatingIncome as number) +
      (c.ttm.cashflow.depreciationAmortization as number);
    const ev =
      c.marketCap +
      (totalDebt(row.balance) as number) +
      leases -
      ((row.balance.cash as number) + (row.balance.shortTermInvestments ?? 0));
    expect(Math.abs(ev / ebitda / (c.metric.evEbitdaTTM as number) - 1)).toBeLessThan(TOLERANCE);
  });

  it('AMD: el EBITDA de Finnhub suma solo ~1 148 M de D&A frente a los 3 046 M del flujo de efectivo', () => {
    const c = companies.AMD;
    const finnhubEbitda =
      ((c.metric.enterpriseValue as number) * M) / (c.metric.evEbitdaTTM as number);
    const addBack = finnhubEbitda - (c.ttm.income.operatingIncome as number);
    expect(addBack / M).toBeGreaterThan(1_050);
    expect(addBack / M).toBeLessThan(1_250);
    expect(c.ttm.cashflow.depreciationAmortization).toBe(3_046 * M);
    // Y la D&A de cada trimestre que sumamos es la del flujo de efectivo (757 M el T1 de 2026).
    expect(row(c.quarter, '2026-03-28').cashflow.depreciationAmortization).toBe(757 * M);
  });

  it('ACN: Finnhub suma 2 355 M de D&A (incluye activos por arrendamiento); la SEC solo etiqueta 1 239 M', () => {
    const c = companies.ACN;
    const finnhubEbitda =
      ((c.metric.enterpriseValue as number) * M) / (c.metric.evEbitdaTTM as number);
    const addBack = finnhubEbitda - (c.ttm.income.operatingIncome as number);
    expect(addBack / M).toBeGreaterThan(2_300);
    expect(addBack / M).toBeLessThan(2_400);
    expect(c.ttm.cashflow.depreciationAmortization).toBeCloseTo(1_239_157_000, -3);
  });

  it('ACN: el 10-K no declara el dividendo anual ni el del T4, pero sí los de los T1 a T3', () => {
    const c = companies.ACN;
    expect(row(c.annual, '2026-08-31').cashflow.dividendPerShare).toBeNull();
    expect(row(c.quarter, '2026-08-31').cashflow.dividendPerShare).toBeNull();
    expect(row(c.quarter, '2026-05-31').cashflow.dividendPerShare).toBe(1.63);
    expect(c.ttm.cashflow.dividendPerShare).toBeNull();
  });

  it('KO: el TTM de dividendos de Finnhub (2.6104) cuenta 5 pagos; el indicado anual (2.12) concuerda con lo declarado', () => {
    const c = companies.KO;
    expect(c.metric.dividendPerShareTTM).toBe(2.6104);
    expect(c.ttm.cashflow.dividendPerShare).toBeCloseTo(2.1, 10);
    expect(c.metric.dividendIndicatedAnnual).toBe(2.12);
    // Con el mismo dividendo, el rendimiento coincide.
    const price = c.marketCap / c.shares;
    expect((c.metric.dividendPerShareTTM as number) / price).toBeCloseTo(
      pct(c.metric.currentDividendYieldTTM) as number,
      3,
    );
  });

  it('T: con el dividendo TTM y el precio de Finnhub, el rendimiento y el P/E coinciden', () => {
    const c = companies.T;
    const finnhubPrice = (c.metric.peTTM as number) * (c.metric.epsTTM as number);
    expect(finnhubPrice).toBeLessThan(c.marketCap / c.shares);
    // P/E con el precio implícito de Finnhub: la diferencia es solo la del BPA (-1 %).
    const pe = finnhubPrice / (c.ttm.income.epsDiluted as number);
    expect(Math.abs(pe / (c.metric.peTTM as number) - 1)).toBeLessThan(0.02);
    expect((c.metric.dividendPerShareTTM as number) / finnhubPrice).toBeCloseTo(
      pct(c.metric.currentDividendYieldTTM) as number,
      2,
    );
    expect(c.ttm.cashflow.dividendPerShare).toBeCloseTo(1.11, 2);
  });

  it('XOM: la capitalización de las métricas (688 133 M) difiere de la del perfil; con ella, los múltiplos coinciden', () => {
    const c = companies.XOM;
    const metricCap = (c.metric.marketCapitalization as number) * M;
    expect(c.marketCap / metricCap - 1).toBeGreaterThan(0.1);
    // Misma foto de precio: el P/S (-2 %, por los ingresos), P/B y P/E a menos del 5 %.
    for (const [ours, finnhub] of [
      [c.snapshot.ps, c.metric.psTTM],
      [c.snapshot.pb, c.metric.pb],
      [c.snapshot.pe, c.metric.peTTM],
    ] as const) {
      expect(Math.abs(difference(ours, num(finnhub)) as number)).toBeLessThan(TOLERANCE);
    }
  });

  it('XOM: los ingresos son "total de ingresos y otros ingresos" (396 627 M); Finnhub usa las ventas (388 227 M)', () => {
    const c = companies.XOM;
    const finnhubRevenue =
      ((c.metric.marketCapitalization as number) * M) / (c.metric.psTTM as number);
    expect(c.ttm.income.revenue as number).toBeGreaterThan(finnhubRevenue);
    expect((c.ttm.income.revenue as number) / finnhubRevenue - 1).toBeLessThan(0.03);
  });

  it('XOM, PFE, T: la empresa no declara costo de ventas ni utilidad operativa con conceptos estándar', () => {
    for (const row of companies.XOM.quarter.slice(0, 4)) {
      expect(row.income.operatingIncome).toBeNull();
      expect(row.income.costOfRevenue).toBeNull();
      expect(row.income.grossProfit).toBeNull();
    }
    for (const row of companies.PFE.quarter.slice(0, 4))
      expect(row.income.operatingIncome).toBeNull();
    for (const row of companies.T.quarter.slice(0, 4)) {
      expect(row.income.costOfRevenue).toBeNull();
      expect(row.income.grossProfit).toBeNull();
    }
  });

  it('PFE: el payout anual de Finnhub (125,75 %) = dividendos pagados / utilidad neta, como el nuestro', () => {
    const c = companies.PFE;
    const fy = c.annual[0] as NormalizedStatementRow;
    const payout = (fy.cashflow.dividendsPaid as number) / (fy.income.netIncome as number);
    expect(Math.abs(payout / pct(c.metric.payoutRatioAnnual)! - 1)).toBeLessThan(0.01);
    // El TTM de Finnhub (82,58 %) equivale a un dividendo de 1.72 sobre un BPA de 2.083, no al BPA GAAP.
    expect(1.72 / pct(c.metric.payoutRatioTTM)!).toBeCloseTo(2.083, 2);
    expect(c.ttm.income.epsDiluted as number).toBeLessThan(1);
  });

  it('CAT: la deuda consolidada solo está en el 10-K, no en los 10-Q de companyfacts', () => {
    const c = companies.CAT;
    for (const q of c.quarter.slice(0, 3)) {
      expect(q.balance.shortTermDebt).toBeNull();
      expect(q.balance.longTermDebt).toBeNull();
    }
    const fy = row(c.annual, '2025-12-31');
    expect(fy.balance.shortTermDebt).toBe(5_514 * M);
    expect(fy.balance.longTermDebt).toBe(30_696 * M);
  });

  it('KO: la deuda corriente (4 996 M) completa la deuda/patrimonio de Finnhub', () => {
    const c = companies.KO;
    expect(
      Math.abs(
        difference(
          c.ratios.debtToEquity,
          num(c.metric['totalDebt/totalEquityQuarterly']),
        ) as number,
      ),
    ).toBeLessThan(0.005);
  });

  it('T y RIVN: el capital contable es el de la matriz, igual que el valor contable de Finnhub', () => {
    for (const symbol of ['T', 'RIVN', 'AAPL', 'KO'] as const) {
      const c = companies[symbol];
      const finnhubBook = c.finnhub.series.quarterly.bookValue?.find(
        (e) => e.period === c.quarter[0]?.periodEnd,
      );
      expect((c.quarter[0]?.balance.equity as number) / M).toBeCloseTo(
        finnhubBook?.v as number,
        -1,
      );
    }
  });

  it('CAT: el flujo de caja libre incluye el equipo arrendado a terceros, como el de Finnhub', () => {
    const c = companies.CAT;
    const fy = c.annual[0] as NormalizedStatementRow;
    const finnhub = c.finnhub.series.annual.fcfMargin?.[0];
    expect((fy.cashflow.freeCashFlow as number) / (fy.income.revenue as number)).toBeCloseTo(
      finnhub?.v as number,
      3,
    );
  });
});

function row(rows: readonly NormalizedStatementRow[], periodEnd: string): NormalizedStatementRow {
  const found = rows.find((r) => r.periodEnd === periodEnd);
  if (!found) throw new Error(`No hay periodo ${periodEnd}`);
  return found;
}
