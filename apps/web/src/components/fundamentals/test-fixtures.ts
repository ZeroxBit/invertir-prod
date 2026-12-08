import {
  BALANCE_ITEMS,
  CASHFLOW_ITEMS,
  INCOME_ITEMS,
  type BalanceValues,
  type CashflowValues,
  type CompanyProfile,
  type EarningsReport,
  type EarningsResponse,
  type FinancialStatementRow,
  type FinancialsResponse,
  type FiscalPeriod,
  type FundamentalRatios,
  type FundamentalsOverview,
  type FundamentalsStatus,
  type IncomeValues,
  type PeriodType,
  type RatiosHistoryPoint,
  type RatiosHistoryResponse,
  type RecommendationTrend,
  type RecommendationsResponse,
} from '@invertir/shared';

const nulls = <K extends string>(items: readonly { key: K }[]) =>
  Object.fromEntries(items.map((item) => [item.key, null])) as Record<K, null>;

interface RowOptions {
  periodType?: PeriodType;
  periodEnd?: string;
  derived?: boolean;
  income?: Partial<IncomeValues>;
  balance?: Partial<BalanceValues>;
  cashflow?: Partial<CashflowValues>;
}

/** Periodo de los estados financieros; todas las partidas son `null` salvo las que se indiquen. */
export function makeRow(
  fiscalYear: number,
  fiscalPeriod: FiscalPeriod,
  options: RowOptions = {},
): FinancialStatementRow {
  const periodType = options.periodType ?? (fiscalPeriod === 'FY' ? 'annual' : 'quarter');
  return {
    periodType,
    fiscalYear,
    fiscalPeriod,
    periodEnd: options.periodEnd ?? `${fiscalYear}-12-31`,
    form: fiscalPeriod === 'FY' ? '10-K' : '10-Q',
    derived: options.derived ?? false,
    income: { ...nulls(INCOME_ITEMS), ...options.income },
    balance: { ...nulls(BALANCE_ITEMS), ...options.balance },
    cashflow: { ...nulls(CASHFLOW_ITEMS), ...options.cashflow },
  };
}

/** Tres años de AMD (más reciente primero), con cifras redondas para comprobar la tabla. */
export function makeAnnualRows(): FinancialStatementRow[] {
  return [
    makeRow(2025, 'FY', {
      periodEnd: '2025-12-27',
      income: {
        revenue: 34_639_000_000,
        costOfRevenue: 17_487_000_000,
        grossProfit: 17_152_000_000,
        operatingIncome: 3_694_000_000,
        netIncome: 4_335_000_000,
        epsDiluted: 2.65,
        sharesDiluted: 1_636_000_000,
        interestExpense: 85_600_000,
      },
      balance: {
        totalAssets: 76_926_000_000,
        totalLiabilities: 13_927_000_000,
        equity: 62_999_000_000,
        cash: 5_539_000_000,
      },
      cashflow: {
        operatingCashFlow: 7_709_000_000,
        capex: 974_000_000,
        freeCashFlow: 6_735_000_000,
        dividendsPaid: null,
        dividendPerShare: null,
      },
    }),
    makeRow(2024, 'FY', {
      periodEnd: '2024-12-28',
      income: {
        revenue: 25_785_000_000,
        grossProfit: 12_725_000_000,
        operatingIncome: 1_900_000_000,
        netIncome: 1_641_000_000,
        epsDiluted: 1.0,
      },
      balance: {
        totalAssets: 69_226_000_000,
        totalLiabilities: 11_000_000_000,
        equity: 57_000_000_000,
      },
      cashflow: { operatingCashFlow: 3_041_000_000, freeCashFlow: 2_405_000_000 },
    }),
    makeRow(2023, 'FY', {
      periodEnd: '2023-12-30',
      income: {
        revenue: 22_680_000_000,
        grossProfit: 11_000_000_000,
        operatingIncome: 400_000_000,
        netIncome: -300_000_000,
        epsDiluted: -0.19,
      },
      balance: {
        totalAssets: 67_885_000_000,
        totalLiabilities: 12_000_000_000,
        equity: 55_000_000_000,
      },
      cashflow: { operatingCashFlow: 1_667_000_000, freeCashFlow: null },
    }),
  ];
}

/** Trimestres de AMD (más reciente primero). El cuarto trimestre de 2025 está derivado. */
export function makeQuarterRows(): FinancialStatementRow[] {
  return [
    makeRow(2026, 'Q3', {
      periodEnd: '2026-09-26',
      derived: true,
      income: { revenue: 13_377_000_000, netIncome: 1_300_000_000, epsDiluted: 0.8 },
    }),
    makeRow(2026, 'Q2', {
      periodEnd: '2026-06-27',
      derived: true,
      income: { revenue: 11_536_000_000, netIncome: 1_100_000_000, epsDiluted: 0.67 },
    }),
    makeRow(2026, 'Q1', {
      periodEnd: '2026-03-28',
      income: { revenue: 10_000_000_000, netIncome: 900_000_000, epsDiluted: 0.55 },
    }),
    makeRow(2025, 'Q4', {
      periodEnd: '2025-12-27',
      derived: true,
      income: { revenue: 9_500_000_000, netIncome: 800_000_000, epsDiluted: 0.5 },
    }),
  ];
}

export function makeFinancials(
  rows: FinancialStatementRow[] = makeAnnualRows(),
  periodType: PeriodType = 'annual',
): FinancialsResponse {
  return { symbol: 'AMD', currency: 'USD', periodType, rows };
}

export function makeProfile(overrides: Partial<CompanyProfile> = {}): CompanyProfile {
  return {
    cik: '0000002488',
    legalName: 'ADVANCED MICRO DEVICES INC',
    isFinancial: false,
    sicCode: '3674',
    sicDescription: 'Semiconductors & Related Devices',
    industry: 'Semiconductors',
    fiscalYearEnd: '1226',
    stateOfIncorporation: 'DE',
    website: 'https://www.amd.com/',
    ipoDate: '1979-10-15',
    sharesOutstanding: 1_632_480_000,
    marketCap: 739_908_964_572,
    beta: 2.609721,
    ...overrides,
  };
}

export function makeRatios(overrides: Partial<FundamentalRatios> = {}): FundamentalRatios {
  return {
    pe: 46.69,
    ps: 7.71,
    pb: 5.12,
    evEbitda: 31.2,
    grossMargin: 0.5371,
    operatingMargin: 0.1772,
    netMargin: 0.1677,
    roe: 0.1158,
    roa: 0.0907,
    debtToEquity: 0.1035,
    currentRatio: 2.7248,
    freeCashFlowYield: 0.0201,
    dividendYield: null,
    payoutRatio: null,
    revenueGrowthYoY: 0.4187,
    epsGrowthYoY: 1.2708,
    beta: 2.6097,
    price: 214.67,
    asOf: '2026-12-03T14:45:25.000Z',
    priceSource: 'quote',
    ...overrides,
  };
}

export function makeOverview(
  status: FundamentalsStatus = 'ready',
  overrides: Partial<FundamentalsOverview> = {},
): FundamentalsOverview {
  return {
    symbol: 'AMD',
    status,
    profile: makeProfile(),
    ratios: makeRatios(),
    updatedAt: '2026-12-07T21:22:38.787Z',
    ...overrides,
  };
}

/** Sin datos (todavía no se descargó nada). */
export function makeEmptyOverview(
  status: FundamentalsStatus,
  message?: string,
): FundamentalsOverview {
  return {
    symbol: 'AMD',
    status,
    profile: null,
    ratios: null,
    updatedAt: null,
    ...(message ? { message } : {}),
  };
}

export function makeRatiosHistory(periodType: PeriodType = 'annual'): RatiosHistoryResponse {
  const point = (
    fiscalYear: number,
    grossMargin: number | null,
    roe: number | null,
  ): RatiosHistoryPoint => ({
    periodEnd: `${fiscalYear}-12-31`,
    fiscalYear,
    fiscalPeriod: 'FY',
    grossMargin,
    operatingMargin: 0.1,
    netMargin: 0.08,
    roe,
    roa: 0.05,
    debtToEquity: 0.1,
    currentRatio: 2,
  });
  return {
    symbol: 'AMD',
    periodType,
    points: [point(2025, 0.5, 0.07), point(2024, 0.49, null), point(2023, 0.46, 0.01)],
  };
}

export function makeEarnings(overrides: Partial<EarningsResponse> = {}): EarningsResponse {
  const report = (
    fiscalYear: number,
    fiscalQuarter: number,
    epsActual: number | null,
    epsEstimate: number | null,
    periodEnd: string,
  ): EarningsReport => ({
    fiscalYear,
    fiscalQuarter,
    epsActual,
    epsEstimate,
    revenueActual: null,
    revenueEstimate: null,
    periodEnd,
    reportDate: periodEnd.replace(/-\d{2}$/, '-30'),
  });
  return {
    symbol: 'AMD',
    next: null,
    history: [
      report(2026, 3, 2.09, 1.9704, '2026-09-26'),
      report(2026, 2, 1.66, 1.6313, '2026-06-27'),
      report(2026, 1, 1.4, null, '2026-03-28'),
      report(2025, 4, 1.2, 1.3, '2025-12-27'),
    ],
    ...overrides,
  };
}

export function makeRecommendations(): RecommendationsResponse {
  const trend = (
    period: string,
    strongBuy: number,
    buy: number,
    hold: number,
  ): RecommendationTrend => ({
    period,
    strongBuy,
    buy,
    hold,
    sell: 0,
    strongSell: 0,
  });
  return {
    symbol: 'AMD',
    trends: [
      trend('2026-12-01', 17, 34, 8),
      trend('2026-11-01', 17, 33, 10),
      trend('2026-10-01', 17, 33, 10),
    ],
  };
}
