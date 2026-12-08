import { describe, expect, it } from 'vitest';

import { FAVORITES_CHANNEL } from './favorites';
import {
  BALANCE_ITEMS,
  CASHFLOW_ITEMS,
  FINANCIALS_DEFAULT_LIMIT,
  FINANCIALS_MAX_LIMIT,
  FINANCIAL_SIC_RANGE,
  FISCAL_PERIODS,
  FUNDAMENTALS_REQUEST_CHANNEL,
  FUNDAMENTALS_STALE_DAYS,
  FUNDAMENTALS_STATUSES,
  INCOME_ITEMS,
  PERIOD_TYPES,
  STATEMENT_ITEMS,
  STATEMENT_TITLES,
  STATEMENT_TYPES,
  isFinancialSic,
  supportsFundamentals,
  type BalanceValues,
  type CashflowValues,
  type FinancialStatementData,
  type FinancialStatementRow,
  type FinancialsResponse,
  type FundamentalsRequest,
  type CompanyProfile,
  type FundamentalRatios,
  type IncomeValues,
  type RatiosHistoryResponse,
  type StatementItemDefinition,
} from './fundamentals';
import { INSTRUMENT_TYPES } from './market';
import { QUOTES_CHANNEL } from './realtime';

const ITEM_LISTS: ReadonlyArray<readonly [string, readonly StatementItemDefinition[]]> = [
  ['resultados', INCOME_ITEMS],
  ['balance', BALANCE_ITEMS],
  ['flujo de efectivo', CASHFLOW_ITEMS],
];

describe('constantes de fundamentales', () => {
  it('define los tipos de estado, de periodo y los periodos fiscales', () => {
    expect(STATEMENT_TYPES).toEqual(['income', 'balance', 'cashflow']);
    expect(PERIOD_TYPES).toEqual(['annual', 'quarter']);
    expect(FISCAL_PERIODS).toEqual(['FY', 'Q1', 'Q2', 'Q3', 'Q4']);
  });

  it('define los estados de la carga, en el orden del ciclo de vida', () => {
    expect(FUNDAMENTALS_STATUSES).toEqual(['pending', 'loading', 'ready', 'unavailable', 'error']);
  });

  it('cada estado financiero tiene un título en español, y solo ellos', () => {
    expect(Object.keys(STATEMENT_TITLES).sort()).toEqual([...STATEMENT_TYPES].sort());
    expect(STATEMENT_TITLES).toEqual({
      income: 'Estado de resultados',
      balance: 'Balance general',
      cashflow: 'Flujo de efectivo',
    });
  });

  it('el canal de carga es "fundamentals-request" y no choca con los demás canales', () => {
    expect(FUNDAMENTALS_REQUEST_CHANNEL).toBe('fundamentals-request');
    expect([QUOTES_CHANNEL, FAVORITES_CHANNEL]).not.toContain(FUNDAMENTALS_REQUEST_CHANNEL);
  });

  it('los datos se consideran viejos a los 7 días', () => {
    expect(FUNDAMENTALS_STALE_DAYS).toBe(7);
  });
});

describe('partidas normalizadas', () => {
  it('estado de resultados: 13 partidas en este orden', () => {
    expect(INCOME_ITEMS.map((item) => item.key)).toEqual([
      'revenue',
      'costOfRevenue',
      'grossProfit',
      'researchAndDevelopment',
      'sellingGeneralAdmin',
      'operatingIncome',
      'interestExpense',
      'pretaxIncome',
      'incomeTax',
      'netIncome',
      'epsBasic',
      'epsDiluted',
      'sharesDiluted',
    ]);
  });

  it('balance general: 15 partidas en este orden', () => {
    expect(BALANCE_ITEMS.map((item) => item.key)).toEqual([
      'cash',
      'shortTermInvestments',
      'receivables',
      'inventory',
      'totalCurrentAssets',
      'ppe',
      'goodwill',
      'totalAssets',
      'accountsPayable',
      'totalCurrentLiabilities',
      'shortTermDebt',
      'longTermDebt',
      'totalLiabilities',
      'equity',
      'sharesOutstanding',
    ]);
  });

  it('flujo de efectivo: 9 partidas en este orden', () => {
    expect(CASHFLOW_ITEMS.map((item) => item.key)).toEqual([
      'operatingCashFlow',
      'capex',
      'freeCashFlow',
      'depreciationAmortization',
      'dividendsPaid',
      'buybacks',
      'investingCashFlow',
      'financingCashFlow',
      'dividendPerShare',
    ]);
  });

  it.each(ITEM_LISTS)('%s: claves y etiquetas no vacías ni repetidas', (_name, items) => {
    const keys = items.map((item) => item.key);
    const labels = items.map((item) => item.label);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(labels).size).toBe(labels.length);
    for (const item of items) {
      expect(item.key).toMatch(/^[a-z][A-Za-z]*$/);
      expect(item.label.trim()).not.toBe('');
    }
  });

  it('las claves no se repiten entre estados (se pueden aplanar sin choques)', () => {
    const all = ITEM_LISTS.flatMap(([, items]) => items.map((item) => item.key));
    expect(new Set(all).size).toBe(all.length);
  });

  it('STATEMENT_ITEMS tiene las tres listas, cada una en su estado', () => {
    expect(Object.keys(STATEMENT_ITEMS).sort()).toEqual([...STATEMENT_TYPES].sort());
    expect(STATEMENT_ITEMS.income).toBe(INCOME_ITEMS);
    expect(STATEMENT_ITEMS.balance).toBe(BALANCE_ITEMS);
    expect(STATEMENT_ITEMS.cashflow).toBe(CASHFLOW_ITEMS);
  });

  it('las unidades son currency, perShare o shares', () => {
    for (const [, items] of ITEM_LISTS) {
      for (const item of items) {
        expect(['currency', 'perShare', 'shares']).toContain(item.unit);
      }
    }
  });

  it('solo los BPA y el dividendo por acción son "por acción"', () => {
    const perShare = ITEM_LISTS.flatMap(([, items]) => items)
      .filter((item) => item.unit === 'perShare')
      .map((item) => item.key);
    expect(perShare).toEqual(['epsBasic', 'epsDiluted', 'dividendPerShare']);
  });

  it('solo las acciones diluidas y en circulación son "acciones"', () => {
    const shares = ITEM_LISTS.flatMap(([, items]) => items)
      .filter((item) => item.unit === 'shares')
      .map((item) => item.key);
    expect(shares).toEqual(['sharesDiluted', 'sharesOutstanding']);
  });

  it('todo lo demás son importes en la divisa', () => {
    const rest = ITEM_LISTS.flatMap(([, items]) => items).filter(
      (item) => item.unit === 'currency',
    );
    // 37 partidas en total: 3 por acción y 2 de acciones; el resto son importes.
    expect(rest).toHaveLength(32);
  });

  it('solo el flujo de caja libre está marcado como calculado', () => {
    const computed = ITEM_LISTS.flatMap(([, items]) => items)
      .filter((item) => 'computed' in item && item.computed === true)
      .map((item) => item.key);
    expect(computed).toEqual(['freeCashFlow']);
  });
});

describe('supportsFundamentals', () => {
  it('solo las acciones tienen fundamentales', () => {
    const supported = INSTRUMENT_TYPES.filter((type) => supportsFundamentals(type));
    expect(supported).toEqual(['stock']);
  });

  it.each(['etf', 'index', 'forex', 'crypto', 'commodity', 'bond'] as const)(
    'rechaza %s',
    (type) => {
      expect(supportsFundamentals(type)).toBe(false);
    },
  );
});

describe('contratos de fundamentales', () => {
  it('una fila de estados lleva las tres listas de partidas', () => {
    const income = Object.fromEntries(INCOME_ITEMS.map((item) => [item.key, null]));
    const balance = Object.fromEntries(BALANCE_ITEMS.map((item) => [item.key, null]));
    const cashflow = Object.fromEntries(CASHFLOW_ITEMS.map((item) => [item.key, null]));
    const row: FinancialStatementRow = {
      periodType: 'quarter',
      fiscalYear: 2026,
      fiscalPeriod: 'Q4',
      periodEnd: '2026-09-26',
      derived: true,
      income: { ...income, revenue: 102_466_000_000 } as IncomeValues,
      balance: balance as BalanceValues,
      cashflow: cashflow as CashflowValues,
    };
    const response: FinancialsResponse = {
      symbol: 'AAPL',
      currency: 'USD',
      periodType: 'quarter',
      rows: [row],
    };
    expect(response.rows[0]?.income.revenue).toBe(102_466_000_000);
    expect(response.rows[0]?.balance.cash).toBeNull();
    expect(Object.keys(row.income)).toHaveLength(INCOME_ITEMS.length);
  });

  it('los datos guardados pueden omitir partidas', () => {
    const data: FinancialStatementData = {
      income: { revenue: 100, netIncome: 10 },
      balance: {},
      cashflow: { operatingCashFlow: 20 },
    };
    expect(JSON.parse(JSON.stringify(data))).toEqual(data);
  });

  it('una petición de carga viaja como JSON', () => {
    const request: FundamentalsRequest = {
      symbol: 'MSFT',
      reason: 'stale',
      at: '2026-12-07T20:00:00Z',
    };
    expect(JSON.parse(JSON.stringify(request))).toEqual(request);
  });
});

describe('isFinancialSic', () => {
  it.each(['6000', '6021', '6199', '6311', '6798', '6799'])(
    '%s es una entidad financiera',
    (sic) => {
      expect(isFinancialSic(sic)).toBe(true);
    },
  );

  it.each(['5999', '6800', '3571', '7372', '2834', '0000', '9999'])(
    '%s no lo es (los bordes son 6000 y 6799)',
    (sic) => {
      expect(isFinancialSic(sic)).toBe(false);
    },
  );

  it.each([undefined, null, '', '   ', 'abcd', '60', '60000', '6.21', '-6021'])(
    'un código ausente o mal formado (%j) no lo es',
    (sic) => {
      expect(isFinancialSic(sic)).toBe(false);
    },
  );

  it('el rango es de 6000 a 6799', () => {
    expect(FINANCIAL_SIC_RANGE).toEqual({ min: 6000, max: 6799 });
  });

  it('tolera espacios alrededor del código', () => {
    expect(isFinancialSic(' 6021 ')).toBe(true);
  });
});

describe('límites de /financials', () => {
  it('por defecto 10 años o 12 trimestres', () => {
    expect(FINANCIALS_DEFAULT_LIMIT).toEqual({ annual: 10, quarter: 12 });
  });

  it('como máximo 12 años o 24 trimestres, y el valor por defecto cabe', () => {
    expect(FINANCIALS_MAX_LIMIT).toEqual({ annual: 12, quarter: 24 });
    for (const period of PERIOD_TYPES) {
      expect(FINANCIALS_DEFAULT_LIMIT[period]).toBeLessThanOrEqual(FINANCIALS_MAX_LIMIT[period]);
    }
  });
});

describe('ampliaciones del contrato (compatibles)', () => {
  it('priceSource e isFinancial son opcionales: un productor antiguo sigue compilando', () => {
    const profile: CompanyProfile = { cik: '0000320193', legalName: 'Apple Inc.' };
    const ratios = { price: null, asOf: null, beta: null } as Partial<FundamentalRatios>;

    expect(profile.isFinancial).toBeUndefined();
    expect(ratios.priceSource).toBeUndefined();
  });

  it('priceSource admite quote, profile y null', () => {
    const sources: FundamentalRatios['priceSource'][] = ['quote', 'profile', null, undefined];

    expect(sources).toHaveLength(4);
  });

  it('RatiosHistoryResponse lleva el periodo y los puntos', () => {
    const history: RatiosHistoryResponse = {
      symbol: 'AAPL',
      periodType: 'annual',
      points: [
        {
          periodEnd: '2025-09-27',
          fiscalYear: 2025,
          fiscalPeriod: 'FY',
          grossMargin: 0.46,
          operatingMargin: 0.32,
          netMargin: 0.27,
          roe: 1.5,
          roa: 0.3,
          debtToEquity: null,
          currentRatio: 0.89,
        },
      ],
    };

    expect(history.points[0]?.debtToEquity).toBeNull();
  });
});
