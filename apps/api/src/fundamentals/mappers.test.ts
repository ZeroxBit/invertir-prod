import { BALANCE_ITEMS, CASHFLOW_ITEMS, INCOME_ITEMS } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import type { EarningsDbRow, ProfileRow, StatementDbRow } from './fundamentals.types';
import {
  splitEarnings,
  toCompanyProfile,
  toEarningsReport,
  toRecommendationTrend,
  toStatementRow,
} from './mappers';

const statementRow = (overrides: Partial<StatementDbRow> = {}): StatementDbRow => ({
  periodType: 'annual',
  periodEnd: new Date('2025-09-27T00:00:00.000Z'),
  fiscalYear: 2025,
  fiscalPeriod: 'FY',
  form: '10-K',
  filedAt: new Date('2025-10-31T00:00:00.000Z'),
  derived: false,
  data: {
    income: { revenue: 416_161_000_000, netIncome: 112_010_000_000, epsDiluted: 7.46 },
    balance: { cash: 35_934_000_000, equity: 73_733_000_000, longTermDebt: 78_328_000_000 },
    cashflow: { operatingCashFlow: 111_482_000_000, capex: 12_715_000_000 },
  },
  ...overrides,
});

describe('toStatementRow', () => {
  it('devuelve TODAS las partidas de cada estado, en la forma del contrato', () => {
    const row = toStatementRow(statementRow());

    expect(Object.keys(row.income).sort()).toEqual(INCOME_ITEMS.map((item) => item.key).sort());
    expect(Object.keys(row.balance).sort()).toEqual(BALANCE_ITEMS.map((item) => item.key).sort());
    expect(Object.keys(row.cashflow).sort()).toEqual(CASHFLOW_ITEMS.map((item) => item.key).sort());
  });

  it('copia los números y las fechas: periodEnd como YYYY-MM-DD y filedAt en ISO', () => {
    const row = toStatementRow(statementRow());

    expect(row).toMatchObject({
      periodType: 'annual',
      fiscalYear: 2025,
      fiscalPeriod: 'FY',
      periodEnd: '2025-09-27',
      form: '10-K',
      filedAt: '2025-10-31T00:00:00.000Z',
      derived: false,
    });
    expect(row.income.revenue).toBe(416_161_000_000);
    expect(row.balance.equity).toBe(73_733_000_000);
  });

  it('una partida ausente (filas antiguas sin shortTermDebt) es null, no undefined ni 0', () => {
    const row = toStatementRow(statementRow());

    expect(row.balance.shortTermDebt).toBeNull();
    expect(row.balance.longTermDebt).toBe(78_328_000_000);
    expect(row.income.costOfRevenue).toBeNull();
    for (const value of [
      ...Object.values(row.income),
      ...Object.values(row.balance),
      ...Object.values(row.cashflow),
    ]) {
      expect(value === null || typeof value === 'number').toBe(true);
    }
  });

  it.each([
    ['un texto', '123'],
    ['NaN', Number.NaN],
    ['infinito', Number.POSITIVE_INFINITY],
    ['un objeto', { value: 1 }],
    ['un booleano', true],
    ['null', null],
  ])('una partida que es %s se lee como null', (_name, value) => {
    const row = toStatementRow(statementRow({ data: { income: { revenue: value } } }));

    expect(row.income.revenue).toBeNull();
  });

  it('conserva los ceros y los negativos (son datos, no ausencias)', () => {
    const row = toStatementRow(
      statementRow({ data: { income: { netIncome: -4_000_000 }, balance: { inventory: 0 } } }),
    );

    expect(row.income.netIncome).toBe(-4_000_000);
    expect(row.balance.inventory).toBe(0);
  });

  it.each([
    ['sin data', null],
    ['data que es una lista', []],
    ['data que es un texto', 'x'],
    ['data vacío', {}],
    ['estados que no son objetos', { income: 5, balance: 'x', cashflow: [] }],
  ])('tolera %s: todas las partidas son null', (_name, data) => {
    const row = toStatementRow(statementRow({ data }));

    expect(Object.values(row.income).every((value) => value === null)).toBe(true);
    expect(Object.values(row.balance).every((value) => value === null)).toBe(true);
    expect(Object.values(row.cashflow).every((value) => value === null)).toBe(true);
  });

  it('calcula el flujo de caja libre (operativo − capex) si no está guardado', () => {
    const row = toStatementRow(statementRow());

    expect(row.cashflow.freeCashFlow).toBe(111_482_000_000 - 12_715_000_000);
  });

  it('no pisa el flujo de caja libre guardado', () => {
    const row = toStatementRow(
      statementRow({ data: { cashflow: { operatingCashFlow: 100, capex: 10, freeCashFlow: 77 } } }),
    );

    expect(row.cashflow.freeCashFlow).toBe(77);
  });

  it('sin capex (o sin flujo operativo) el flujo de caja libre queda en null: nunca se inventa', () => {
    expect(
      toStatementRow(statementRow({ data: { cashflow: { operatingCashFlow: 100 } } })).cashflow
        .freeCashFlow,
    ).toBeNull();
    expect(
      toStatementRow(statementRow({ data: { cashflow: { capex: 10 } } })).cashflow.freeCashFlow,
    ).toBeNull();
  });

  it('form y filedAt son opcionales: si no constan, no vienen', () => {
    const row = toStatementRow(statementRow({ form: null, filedAt: null }));

    expect(row).not.toHaveProperty('form');
    expect(row).not.toHaveProperty('filedAt');
  });

  it('un trimestre derivado conserva derived true', () => {
    const row = toStatementRow(
      statementRow({ periodType: 'quarter', fiscalPeriod: 'Q4', derived: true }),
    );

    expect(row).toMatchObject({ periodType: 'quarter', fiscalPeriod: 'Q4', derived: true });
  });
});

const profileRow = (overrides: Partial<ProfileRow> = {}): ProfileRow => ({
  cik: '0000320193',
  legalName: 'Apple Inc.',
  sicCode: '3571',
  sicDescription: 'Electronic Computers',
  industry: 'Technology',
  fiscalYearEnd: '0927',
  stateOfIncorporation: 'CA',
  website: 'https://www.apple.com/',
  ipoDate: new Date('1980-12-12T00:00:00.000Z'),
  sharesOutstanding: 14_594_180_000,
  marketCap: 5_026_245_752_000,
  beta: 1.1,
  ...overrides,
});

describe('toCompanyProfile', () => {
  it('copia todos los datos y da la fecha de la salida a bolsa como YYYY-MM-DD', () => {
    expect(toCompanyProfile(profileRow())).toEqual({
      cik: '0000320193',
      legalName: 'Apple Inc.',
      sicCode: '3571',
      sicDescription: 'Electronic Computers',
      industry: 'Technology',
      fiscalYearEnd: '0927',
      stateOfIncorporation: 'CA',
      website: 'https://www.apple.com/',
      ipoDate: '1980-12-12',
      sharesOutstanding: 14_594_180_000,
      marketCap: 5_026_245_752_000,
      beta: 1.1,
      isFinancial: false,
    });
  });

  it('los datos que la fuente no trae no vienen en la respuesta', () => {
    const profile = toCompanyProfile(
      profileRow({
        sicCode: null,
        sicDescription: null,
        industry: null,
        fiscalYearEnd: null,
        stateOfIncorporation: null,
        website: null,
        ipoDate: null,
        sharesOutstanding: null,
        marketCap: null,
        beta: null,
      }),
    );

    expect(profile).toEqual({ cik: '0000320193', legalName: 'Apple Inc.', isFinancial: false });
  });

  it.each([
    ['6021', true], // bancos comerciales
    ['6311', true], // aseguradoras de vida
    ['6000', true],
    ['6799', true],
    ['5999', false],
    ['6800', false],
    ['3571', false],
  ])('con el SIC %s, isFinancial es %s', (sicCode, expected) => {
    expect(toCompanyProfile(profileRow({ sicCode })).isFinancial).toBe(expected);
  });

  it('sin código SIC no es una entidad financiera', () => {
    expect(toCompanyProfile(profileRow({ sicCode: null })).isFinancial).toBe(false);
  });
});

const earningsRow = (overrides: Partial<EarningsDbRow> = {}): EarningsDbRow => ({
  fiscalYear: 2026,
  fiscalQuarter: 4,
  periodEnd: new Date('2026-09-30T00:00:00.000Z'),
  reportDate: new Date('2026-10-30T00:00:00.000Z'),
  epsActual: 2.1,
  epsEstimate: 2.0263,
  revenueActual: 102_000_000_000,
  revenueEstimate: 101_000_000_000,
  ...overrides,
});

describe('toEarningsReport', () => {
  it('copia los datos con las fechas como YYYY-MM-DD', () => {
    expect(toEarningsReport(earningsRow())).toEqual({
      fiscalYear: 2026,
      fiscalQuarter: 4,
      periodEnd: '2026-09-30',
      reportDate: '2026-10-30',
      epsActual: 2.1,
      epsEstimate: 2.0263,
      revenueActual: 102_000_000_000,
      revenueEstimate: 101_000_000_000,
    });
  });

  it('las fechas ausentes no vienen; las cifras ausentes son null', () => {
    const report = toEarningsReport(
      earningsRow({ periodEnd: null, reportDate: null, epsActual: null, revenueActual: null }),
    );

    expect(report).not.toHaveProperty('periodEnd');
    expect(report).not.toHaveProperty('reportDate');
    expect(report).toMatchObject({ epsActual: null, revenueActual: null });
  });
});

describe('splitEarnings', () => {
  const TODAY = '2026-12-07';
  const past = (year: number, quarter: number) =>
    earningsRow({ fiscalYear: year, fiscalQuarter: quarter, epsActual: 1 });
  const upcoming = (reportDate: string, quarter = 1) =>
    earningsRow({
      fiscalYear: 2027,
      fiscalQuarter: quarter,
      reportDate: new Date(`${reportDate}T00:00:00.000Z`),
      epsActual: null,
      revenueActual: null,
    });

  it('el historial son los resultados con BPA real, del más reciente al más antiguo', () => {
    const { history } = splitEarnings(
      [past(2026, 2), past(2026, 4), past(2025, 4), past(2026, 3)],
      TODAY,
    );

    expect(history.map((report) => [report.fiscalYear, report.fiscalQuarter])).toEqual([
      [2026, 4],
      [2026, 3],
      [2026, 2],
      [2025, 4],
    ]);
  });

  it('next es la fecha prevista más próxima, de hoy en adelante, aunque haya otras más lejanas', () => {
    const { next, history } = splitEarnings(
      [past(2026, 4), upcoming('2027-04-29', 2), upcoming('2027-01-29', 1)],
      TODAY,
    );

    expect(next).toMatchObject({ fiscalQuarter: 1, reportDate: '2027-01-29', epsActual: null });
    expect(history).toHaveLength(1);
  });

  it('una fecha prevista de HOY cuenta como próxima', () => {
    expect(splitEarnings([upcoming('2026-12-07')], TODAY).next?.reportDate).toBe('2026-12-07');
  });

  it('una fecha ya pasada sin BPA real no es "lo próximo" y no sale en el historial', () => {
    const result = splitEarnings([upcoming('2026-12-06')], TODAY);

    expect(result).toEqual({ next: null, history: [] });
  });

  it('sin fecha prevista, next es null', () => {
    expect(splitEarnings([past(2026, 4)], TODAY).next).toBeNull();
  });

  it('una fila sin BPA real y sin fecha de presentación no es "lo próximo"', () => {
    const noDate = earningsRow({ epsActual: null, reportDate: null });

    expect(splitEarnings([noDate], TODAY).next).toBeNull();
  });

  it('sin filas, next null e historial vacío', () => {
    expect(splitEarnings([], TODAY)).toEqual({ next: null, history: [] });
  });
});

describe('toRecommendationTrend', () => {
  it('copia las cinco categorías y da el mes como YYYY-MM-DD', () => {
    expect(
      toRecommendationTrend({
        period: new Date('2026-12-01T00:00:00.000Z'),
        strongBuy: 12,
        buy: 21,
        hold: 13,
        sell: 3,
        strongSell: 2,
      }),
    ).toEqual({ period: '2026-12-01', strongBuy: 12, buy: 21, hold: 13, sell: 3, strongSell: 2 });
  });
});
