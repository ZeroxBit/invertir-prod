import {
  STATEMENT_ITEMS,
  type FinancialStatementRow,
  type PeriodType,
  type RatiosHistoryPoint,
  type StatementItemDefinition,
  type StatementType,
} from '@invertir/shared';
import { periodLabel, periodShortLabel } from './format';

/** Columna de la tabla: un periodo. */
export interface StatementColumn {
  key: string;
  label: string;
  /** Último día del periodo (`YYYY-MM-DD`). */
  periodEnd: string;
  /** El periodo es un cálculo (cuarto trimestre o resta de acumulados), no un informe. */
  derived: boolean;
}

/** Fila de la tabla: una partida con su valor en cada periodo (en el orden de las columnas). */
export interface StatementLine {
  item: StatementItemDefinition;
  values: Array<number | null>;
}

export interface StatementTableData {
  /**
   * Decimales de los importes en millones de TODA la tabla: 0 si el mayor importe llega a 1,000
   * millones y 1 si es menor (así no se mezclan "131" y "92.0" en la misma fila).
   */
  millionsDecimals: 0 | 1;
  columns: StatementColumn[];
  /** Solo las partidas con algún dato. */
  lines: StatementLine[];
  /** Cuántas partidas se ocultaron por no tener dato en ningún periodo. */
  hiddenCount: number;
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Importe (en unidades) desde el que la tabla se escribe en millones enteros: 1,000 millones. */
export const WHOLE_MILLIONS_THRESHOLD = 1_000_000_000;

/**
 * Decimales con los que se escriben, en millones, todos los importes de un estado: 0 si el mayor
 * importe (en valor absoluto) es de 1,000 millones o más, y 1 si es menor (un estado de una
 * empresa pequeña, donde 92.0 y 34.0 millones no pueden redondearse a enteros). Solo cuentan los
 * importes en divisa; los importes por acción llevan siempre 2 decimales.
 */
export function millionsDecimalsFor(
  rows: readonly FinancialStatementRow[],
  statement: StatementType,
): 0 | 1 {
  let largest = 0;
  for (const item of STATEMENT_ITEMS[statement]) {
    if (item.unit !== 'currency') continue;
    for (const row of rows) {
      const value = (row[statement] as Record<string, number | null | undefined>)[item.key];
      if (isNumber(value)) largest = Math.max(largest, Math.abs(value));
    }
  }
  return largest >= WHOLE_MILLIONS_THRESHOLD ? 0 : 1;
}

/**
 * Datos de la tabla de un estado: los periodos son las columnas (de más reciente a más antiguo,
 * como llegan de la API) y las partidas, las filas. Las partidas sin dato en ningún periodo se
 * quitan y se cuentan en `hiddenCount`.
 */
export function buildStatementTable(
  rows: readonly FinancialStatementRow[],
  statement: StatementType,
): StatementTableData {
  const columns = rows.map((row) => ({
    key: `${row.fiscalYear}-${row.fiscalPeriod}`,
    label: periodLabel(row.fiscalYear, row.fiscalPeriod),
    periodEnd: row.periodEnd,
    derived: row.derived,
  }));

  const lines: StatementLine[] = [];
  let hiddenCount = 0;
  for (const item of STATEMENT_ITEMS[statement]) {
    const values = rows.map((row) => {
      const value = (row[statement] as Record<string, number | null | undefined>)[item.key];
      return isNumber(value) ? value : null;
    });
    if (values.some((value) => value !== null)) lines.push({ item, values });
    else hiddenCount += 1;
  }
  return { millionsDecimals: millionsDecimalsFor(rows, statement), columns, lines, hiddenCount };
}

/** Valores de una partida de un estado en cada periodo, o `null` si falta. */
function pick(
  rows: readonly FinancialStatementRow[],
  statement: StatementType,
  key: string,
): Array<number | null> {
  return rows.map((row) => {
    const value = (row[statement] as Record<string, number | null | undefined>)[key];
    return isNumber(value) ? value : null;
  });
}

/** Periodos de un gráfico, de ANTIGUO a RECIENTE (la tabla va al revés). */
export interface ChartPeriods {
  categories: string[];
  rows: FinancialStatementRow[];
}

export function chartPeriods(
  rows: readonly FinancialStatementRow[],
  periodType: PeriodType,
): ChartPeriods {
  const ordered = [...rows].reverse();
  return {
    rows: ordered,
    categories: ordered.map((row) =>
      periodShortLabel(row.fiscalYear, row.fiscalPeriod, periodType),
    ),
  };
}

/** Series de las barras del estado de resultados: ingresos y utilidad neta (las de la tabla). */
export function incomeSeries(rows: readonly FinancialStatementRow[]) {
  return {
    revenue: pick(rows, 'income', 'revenue'),
    netIncome: pick(rows, 'income', 'netIncome'),
  };
}

/**
 * Series del gráfico de márgenes: salen del histórico de ratios de la API (`/ratios/history`), no
 * de dividir las filas de la tabla, para que la pestaña Ratios y la de Finanzas cuenten lo mismo.
 * Hay empresas que declaran el costo de ventas pero no la utilidad bruta (WMT, ACN, PFE, CAT…): el
 * ratio la deduce y la tabla solo muestra lo que declara la empresa. Cada periodo (`rows`, de
 * antiguo a reciente) busca su punto por año fiscal y periodo; sin punto o sin valor, `null`.
 */
export function marginSeries(
  rows: readonly FinancialStatementRow[],
  points: readonly RatiosHistoryPoint[],
) {
  const byPeriod = new Map(
    points.map((point) => [`${point.fiscalYear}-${point.fiscalPeriod}`, point]),
  );
  const pickMargin = (key: 'grossMargin' | 'operatingMargin' | 'netMargin') =>
    rows.map((row) => {
      const value = byPeriod.get(`${row.fiscalYear}-${row.fiscalPeriod}`)?.[key];
      return isNumber(value) ? value : null;
    });
  return {
    grossMargin: pickMargin('grossMargin'),
    operatingMargin: pickMargin('operatingMargin'),
    netMargin: pickMargin('netMargin'),
  };
}

/** Series del gráfico del balance: activos, pasivos y capital contable. */
export function balanceSeries(rows: readonly FinancialStatementRow[]) {
  return {
    totalAssets: pick(rows, 'balance', 'totalAssets'),
    totalLiabilities: pick(rows, 'balance', 'totalLiabilities'),
    equity: pick(rows, 'balance', 'equity'),
  };
}

/** Series del gráfico del flujo de efectivo: flujo operativo y flujo de caja libre. */
export function cashflowSeries(rows: readonly FinancialStatementRow[]) {
  return {
    operatingCashFlow: pick(rows, 'cashflow', 'operatingCashFlow'),
    freeCashFlow: pick(rows, 'cashflow', 'freeCashFlow'),
  };
}

/** ¿Algún valor de la lista tiene dato? */
export function hasAnyValue(values: ReadonlyArray<number | null>): boolean {
  return values.some((value) => value !== null);
}

/**
 * BPA diluido de los últimos 12 meses: la suma de los 4 trimestres más recientes, o `null` si falta
 * alguno (no se estima con menos). Las filas van de la más reciente a la más antigua.
 */
export function trailingEps(quarterRows: readonly FinancialStatementRow[]): number | null {
  const lastFour = quarterRows.slice(0, 4);
  if (lastFour.length < 4) return null;
  const values = lastFour.map((row) => row.income.epsDiluted);
  if (!values.every(isNumber)) return null;
  return values.reduce((sum, value) => sum + value, 0);
}

/**
 * ¿La empresa no pagó dividendos en los últimos 12 meses? Sí si hay los 4 trimestres más recientes,
 * con su flujo de efectivo informado (si no, un "vacío" sería un dato que falta, no un "no pagó"),
 * y en ninguno hay dividendos pagados ni dividendo por acción (vacío o cero). Con menos de 4
 * trimestres, sin flujo de efectivo o si alguno sí pagó, da `false` (el ratio sigue siendo "—").
 */
export function hasNoDividends(quarterRows: readonly FinancialStatementRow[]): boolean {
  const lastFour = quarterRows.slice(0, 4);
  if (lastFour.length < 4) return false;
  const none = (value: number | null | undefined) =>
    value === null || value === undefined || value === 0;
  return lastFour.every(
    (row) =>
      isNumber(row.cashflow.operatingCashFlow) &&
      none(row.cashflow.dividendsPaid) &&
      none(row.cashflow.dividendPerShare),
  );
}
