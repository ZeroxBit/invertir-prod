import { describe, expect, it } from 'vitest';
import { makeAnnualRows, makeQuarterRows, makeRatiosHistory, makeRow } from '../test-fixtures';
import {
  balanceSeries,
  buildStatementTable,
  cashflowSeries,
  chartPeriods,
  hasAnyValue,
  hasNoDividends,
  incomeSeries,
  marginSeries,
  millionsDecimalsFor,
  trailingEps,
  WHOLE_MILLIONS_THRESHOLD,
} from './statements';

describe('buildStatementTable', () => {
  it('los periodos son columnas, de más reciente a más antiguo', () => {
    const { columns } = buildStatementTable(makeAnnualRows(), 'income');

    expect(columns.map((column) => column.label)).toEqual(['FY 2025', 'FY 2024', 'FY 2023']);
    expect(columns.map((column) => column.periodEnd)).toEqual([
      '2025-12-27',
      '2024-12-28',
      '2023-12-30',
    ]);
  });

  it('las partidas son filas, en el orden de las listas del contrato, con su valor por periodo', () => {
    const { lines } = buildStatementTable(makeAnnualRows(), 'income');

    expect(lines.map((line) => line.item.key)).toEqual([
      'revenue',
      'costOfRevenue',
      'grossProfit',
      'operatingIncome',
      'interestExpense',
      'netIncome',
      'epsDiluted',
      'sharesDiluted',
    ]);
    expect(lines[0]?.values).toEqual([34_639_000_000, 25_785_000_000, 22_680_000_000]);
  });

  it('un periodo sin dato en una partida es null, no un cero', () => {
    const { lines } = buildStatementTable(makeAnnualRows(), 'income');

    const cost = lines.find((line) => line.item.key === 'costOfRevenue');
    expect(cost?.values).toEqual([17_487_000_000, null, null]);
  });

  it('oculta las filas sin ningún dato y las cuenta', () => {
    const { lines, hiddenCount } = buildStatementTable(makeAnnualRows(), 'income');

    // El estado de resultados tiene 13 partidas; 8 tienen datos.
    expect(lines).toHaveLength(8);
    expect(hiddenCount).toBe(5);
  });

  it('cada estado usa sus propias partidas', () => {
    const balance = buildStatementTable(makeAnnualRows(), 'balance');
    expect(balance.lines.map((line) => line.item.key)).toEqual([
      'cash',
      'totalAssets',
      'totalLiabilities',
      'equity',
    ]);
    expect(balance.hiddenCount).toBe(11);

    const cashflow = buildStatementTable(makeAnnualRows(), 'cashflow');
    expect(cashflow.lines.map((line) => line.item.key)).toEqual([
      'operatingCashFlow',
      'capex',
      'freeCashFlow',
    ]);
  });

  it('marca los periodos derivados', () => {
    const { columns } = buildStatementTable(makeQuarterRows(), 'income');

    expect(columns.map((column) => [column.label, column.derived])).toEqual([
      ['T3 2026', true],
      ['T2 2026', true],
      ['T1 2026', false],
      ['T4 2025', true],
    ]);
  });

  it('sin periodos no hay columnas y todas las partidas se ocultan', () => {
    const { columns, lines, hiddenCount } = buildStatementTable([], 'income');

    expect(columns).toEqual([]);
    expect(lines).toEqual([]);
    expect(hiddenCount).toBe(13);
  });
});

describe('series de los gráficos (cuadran con la tabla)', () => {
  const rows = makeAnnualRows();

  it('chartPeriods invierte el orden: de antiguo a reciente, con etiquetas cortas', () => {
    const { categories, rows: ordered } = chartPeriods(rows, 'annual');

    expect(categories).toEqual(['2023', '2024', '2025']);
    expect(ordered.map((row) => row.fiscalYear)).toEqual([2023, 2024, 2025]);
  });

  it('los trimestres se rotulan T3 26', () => {
    expect(chartPeriods(makeQuarterRows(), 'quarter').categories).toEqual([
      'T4 25',
      'T1 26',
      'T2 26',
      'T3 26',
    ]);
  });

  it('ingresos y utilidad neta son los mismos números que la tabla', () => {
    const { rows: ordered } = chartPeriods(rows, 'annual');
    const series = incomeSeries(ordered);
    const table = buildStatementTable(rows, 'income');

    const revenue = table.lines.find((line) => line.item.key === 'revenue')?.values ?? [];
    const netIncome = table.lines.find((line) => line.item.key === 'netIncome')?.values ?? [];
    expect(series.revenue).toEqual([...revenue].reverse());
    expect(series.netIncome).toEqual([...netIncome].reverse());
  });

  it('las barras no incluyen márgenes: esos vienen del histórico de ratios', () => {
    const { rows: ordered } = chartPeriods(rows, 'annual');

    expect(Object.keys(incomeSeries(ordered))).toEqual(['revenue', 'netIncome']);
  });

  it('un hueco en la fila sigue siendo un hueco en la serie (nunca un cero)', () => {
    const { rows: ordered } = chartPeriods(rows, 'annual');

    expect(cashflowSeries(ordered).freeCashFlow).toEqual([null, 2_405_000_000, 6_735_000_000]);
  });

  it('balance: activos, pasivos y capital', () => {
    const { rows: ordered } = chartPeriods(rows, 'annual');
    const series = balanceSeries(ordered);

    expect(series.totalAssets).toEqual([67_885_000_000, 69_226_000_000, 76_926_000_000]);
    expect(series.equity).toEqual([55_000_000_000, 57_000_000_000, 62_999_000_000]);
  });

  it('hasAnyValue distingue una serie vacía de una con un cero', () => {
    expect(hasAnyValue([null, null])).toBe(false);
    expect(hasAnyValue([null, 0])).toBe(true);
    expect(hasAnyValue([])).toBe(false);
  });
});

describe('trailingEps', () => {
  it('suma el BPA diluido de los 4 trimestres más recientes', () => {
    expect(trailingEps(makeQuarterRows())).toBeCloseTo(0.8 + 0.67 + 0.55 + 0.5, 6);
  });

  it('con menos de 4 trimestres o con un hueco no estima', () => {
    expect(trailingEps(makeQuarterRows().slice(0, 3))).toBeNull();
    const withGap = makeQuarterRows();
    withGap[1] = makeRow(2026, 'Q2', { income: { epsDiluted: null } });
    expect(trailingEps(withGap)).toBeNull();
  });

  it('una pérdida cuenta con su signo', () => {
    const rows = [0.5, 0.4, -2, 0.3].map((eps, index) =>
      makeRow(2026, `Q${4 - index}` as 'Q4', { income: { epsDiluted: eps } }),
    );

    expect(trailingEps(rows)).toBeCloseTo(-0.8, 6);
  });
});

describe('millionsDecimalsFor', () => {
  it('con un importe de 1,000 millones o más (el mayor de la tabla), enteros', () => {
    expect(millionsDecimalsFor(makeAnnualRows(), 'income')).toBe(0);
    expect(millionsDecimalsFor(makeAnnualRows(), 'balance')).toBe(0);
    expect(millionsDecimalsFor(makeAnnualRows(), 'cashflow')).toBe(0);
  });

  it('con todos los importes por debajo de 1,000 millones, un decimal', () => {
    const rows = [
      makeRow(2025, 'FY', { income: { revenue: 850_000_000, netIncome: 92_000_000 } }),
      makeRow(2024, 'FY', { income: { revenue: 700_000_000 } }),
    ];

    expect(millionsDecimalsFor(rows, 'income')).toBe(1);
  });

  it('el umbral es exactamente 1,000 millones', () => {
    const at = [makeRow(2025, 'FY', { income: { revenue: WHOLE_MILLIONS_THRESHOLD } })];
    const below = [makeRow(2025, 'FY', { income: { revenue: WHOLE_MILLIONS_THRESHOLD - 1 } })];

    expect(WHOLE_MILLIONS_THRESHOLD).toBe(1_000_000_000);
    expect(millionsDecimalsFor(at, 'income')).toBe(0);
    expect(millionsDecimalsFor(below, 'income')).toBe(1);
  });

  it('cuenta el valor absoluto: una pérdida grande también pide enteros', () => {
    const rows = [makeRow(2025, 'FY', { income: { revenue: 500_000_000, netIncome: -2e9 } })];

    expect(millionsDecimalsFor(rows, 'income')).toBe(0);
  });

  it('no cuentan los importes por acción ni las acciones (solo importes en divisa)', () => {
    const rows = [
      makeRow(2025, 'FY', {
        income: { revenue: 400_000_000, epsDiluted: 5_000_000_000, sharesDiluted: 9e9 },
      }),
    ];

    expect(millionsDecimalsFor(rows, 'income')).toBe(1);
  });

  it('cuenta los importes de su propio estado, no los de los demás', () => {
    const rows = [
      makeRow(2025, 'FY', {
        income: { revenue: 400_000_000 },
        balance: { totalAssets: 76_926_000_000 },
      }),
    ];

    expect(millionsDecimalsFor(rows, 'income')).toBe(1);
    expect(millionsDecimalsFor(rows, 'balance')).toBe(0);
  });

  it('sin periodos o sin datos, un decimal (no hay nada que redondear)', () => {
    expect(millionsDecimalsFor([], 'income')).toBe(1);
  });

  it('buildStatementTable lo lleva en millionsDecimals', () => {
    expect(buildStatementTable(makeAnnualRows(), 'income').millionsDecimals).toBe(0);
    expect(
      buildStatementTable([makeRow(2025, 'FY', { income: { revenue: 100_000_000 } })], 'income')
        .millionsDecimals,
    ).toBe(1);
  });
});

describe('hasNoDividends', () => {
  /** Cuatro trimestres con flujo de efectivo informado; `cashflow` pisa las partidas de un trimestre. */
  const quarters = (overrides: Record<number, Record<string, number | null>> = {}) =>
    [
      [2026, 'Q3'],
      [2026, 'Q2'],
      [2026, 'Q1'],
      [2025, 'Q4'],
      [2025, 'Q3'],
    ].map(([year, quarter], index) =>
      makeRow(year as number, quarter as 'Q1', {
        cashflow: { operatingCashFlow: 1_000_000_000, ...overrides[index] },
      }),
    );

  it('sí si en los 4 trimestres más recientes no hay dividendos (vacío o cero)', () => {
    expect(hasNoDividends(quarters())).toBe(true);
    expect(
      hasNoDividends(
        quarters({ 0: { dividendsPaid: 0 }, 1: { dividendPerShare: 0 }, 2: { dividendsPaid: 0 } }),
      ),
    ).toBe(true);
  });

  it('no si alguno de los 4 pagó dividendos o declaró dividendo por acción', () => {
    expect(hasNoDividends(quarters({ 3: { dividendsPaid: 250_000_000 } }))).toBe(false);
    expect(hasNoDividends(quarters({ 0: { dividendPerShare: 0.25 } }))).toBe(false);
  });

  it('el quinto trimestre no cuenta (solo los últimos 12 meses)', () => {
    expect(hasNoDividends(quarters({ 4: { dividendsPaid: 250_000_000 } }))).toBe(true);
  });

  it('con menos de 4 trimestres no se sabe: no', () => {
    expect(hasNoDividends(quarters().slice(0, 3))).toBe(false);
    expect(hasNoDividends([])).toBe(false);
  });

  it('si falta el flujo de efectivo de algún trimestre, el hueco es un dato que falta (no "sin dividendos")', () => {
    expect(hasNoDividends(quarters({ 2: { operatingCashFlow: null } }))).toBe(false);
    // Trimestres sin ninguna partida (p. ej. solo con estado de resultados).
    expect(hasNoDividends(makeQuarterRows())).toBe(false);
  });
});

describe('marginSeries (márgenes del gráfico de Finanzas)', () => {
  const rows = makeAnnualRows();
  const { rows: ordered } = chartPeriods(rows, 'annual');

  it('salen de los puntos del histórico de ratios, de antiguo a reciente, no de la tabla', () => {
    const { points } = makeRatiosHistory('annual');
    const series = marginSeries(ordered, points);

    // makeRatiosHistory: bruto 0.46, 0.49 y 0.5 (2023, 2024, 2025), operativo 0.1 y neto 0.08.
    expect(series.grossMargin).toEqual([0.46, 0.49, 0.5]);
    expect(series.operatingMargin).toEqual([0.1, 0.1, 0.1]);
    expect(series.netMargin).toEqual([0.08, 0.08, 0.08]);
  });

  it('dice lo mismo que la tarjeta de Ratios aunque la empresa no declare la utilidad bruta (WMT, ACN, PFE, CAT)', () => {
    // La tabla solo tiene costo de ventas (sin utilidad bruta): dividir filas daría un hueco.
    const wmt = [
      makeRow(2025, 'FY', { income: { revenue: 1000, costOfRevenue: 750, grossProfit: null } }),
    ];
    const points = [{ ...makeRatiosHistory().points[0]!, fiscalYear: 2025, grossMargin: 0.25 }];

    expect(marginSeries(wmt, points).grossMargin).toEqual([0.25]);
  });

  it('un periodo sin punto, o con el ratio vacío, es un hueco (null), nunca un cero', () => {
    const points = makeRatiosHistory().points.filter((point) => point.fiscalYear !== 2024);
    const series = marginSeries(ordered, points);

    expect(series.grossMargin).toEqual([0.46, null, 0.5]);
    const empty = [{ ...makeRatiosHistory().points[0]!, operatingMargin: null }];
    expect(marginSeries([ordered[2]!], empty).operatingMargin).toEqual([null]);
  });

  it('empareja por año fiscal y periodo: un trimestre no toma el punto del año', () => {
    const quarter = [makeRow(2025, 'Q3'), makeRow(2025, 'FY')];
    const points = [
      { ...makeRatiosHistory().points[0]!, fiscalPeriod: 'FY' as const, grossMargin: 0.5 },
      { ...makeRatiosHistory().points[0]!, fiscalPeriod: 'Q3' as const, grossMargin: 0.4 },
    ];

    expect(marginSeries(quarter, points).grossMargin).toEqual([0.4, 0.5]);
  });

  it('sin histórico, todo son huecos', () => {
    expect(marginSeries(ordered, []).grossMargin).toEqual([null, null, null]);
  });
});
