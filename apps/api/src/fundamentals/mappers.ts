import {
  BALANCE_ITEMS,
  CASHFLOW_ITEMS,
  INCOME_ITEMS,
  isFinancialSic,
  type CompanyProfile,
  type EarningsReport,
  type FinancialStatementRow,
  type FiscalPeriod,
  type RecommendationTrend,
  type StatementItemDefinition,
} from '@invertir/shared';

import type {
  EarningsDbRow,
  ProfileRow,
  RecommendationDbRow,
  StatementDbRow,
} from './fundamentals.types';

/** Fecha de calendario (columna `DATE`) como `YYYY-MM-DD`. */
export function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Toma las partidas de un estado del JSON `data`. Tolera lo que falte: una partida ausente (filas
 * antiguas sin `shortTermDebt`), `null`, un texto o un número no finito es `null` ("sin dato"); nunca
 * se inventa. También tolera que el estado entero falte o no sea un objeto.
 */
function readItems<K extends string>(
  definitions: readonly StatementItemDefinition<K>[],
  source: unknown,
): Record<K, number | null> {
  const items = {} as Record<K, number | null>;
  const values = isRecord(source) ? source : {};
  for (const { key } of definitions) {
    const value = values[key];
    items[key] = typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  return items;
}

/**
 * Una fila de `financial_statements` en la forma del contrato: con TODAS las partidas de cada
 * estado, las que no vienen en `data` a `null`. El flujo de caja libre, si no está guardado, se
 * calcula (flujo operativo − capex) cuando se tienen los dos datos.
 */
export function toStatementRow(row: StatementDbRow): FinancialStatementRow {
  const data = isRecord(row.data) ? row.data : {};
  const income = readItems(INCOME_ITEMS, data.income);
  const balance = readItems(BALANCE_ITEMS, data.balance);
  const cashflow = readItems(CASHFLOW_ITEMS, data.cashflow);
  if (
    cashflow.freeCashFlow === null &&
    cashflow.operatingCashFlow !== null &&
    cashflow.capex !== null
  ) {
    cashflow.freeCashFlow = cashflow.operatingCashFlow - cashflow.capex;
  }

  const result: FinancialStatementRow = {
    periodType: row.periodType,
    fiscalYear: row.fiscalYear,
    fiscalPeriod: row.fiscalPeriod as FiscalPeriod,
    periodEnd: toDateString(row.periodEnd),
    derived: row.derived,
    income,
    balance,
    cashflow,
  };
  if (row.form !== null) result.form = row.form;
  if (row.filedAt !== null) result.filedAt = row.filedAt.toISOString();
  return result;
}

/** El perfil en la forma del contrato: los datos que faltan no vienen, e `isFinancial` sale del SIC. */
export function toCompanyProfile(row: ProfileRow): CompanyProfile {
  const profile: CompanyProfile = {
    cik: row.cik,
    legalName: row.legalName,
    isFinancial: isFinancialSic(row.sicCode),
  };
  if (row.sicCode !== null) profile.sicCode = row.sicCode;
  if (row.sicDescription !== null) profile.sicDescription = row.sicDescription;
  if (row.industry !== null) profile.industry = row.industry;
  if (row.fiscalYearEnd !== null) profile.fiscalYearEnd = row.fiscalYearEnd;
  if (row.stateOfIncorporation !== null) profile.stateOfIncorporation = row.stateOfIncorporation;
  if (row.website !== null) profile.website = row.website;
  if (row.ipoDate !== null) profile.ipoDate = toDateString(row.ipoDate);
  if (row.sharesOutstanding !== null) profile.sharesOutstanding = row.sharesOutstanding;
  if (row.marketCap !== null) profile.marketCap = row.marketCap;
  if (row.beta !== null) profile.beta = row.beta;
  return profile;
}

/** Unos resultados trimestrales en la forma del contrato. */
export function toEarningsReport(row: EarningsDbRow): EarningsReport {
  const report: EarningsReport = {
    fiscalYear: row.fiscalYear,
    fiscalQuarter: row.fiscalQuarter,
    epsActual: row.epsActual,
    epsEstimate: row.epsEstimate,
    revenueActual: row.revenueActual,
    revenueEstimate: row.revenueEstimate,
  };
  if (row.periodEnd !== null) report.periodEnd = toDateString(row.periodEnd);
  if (row.reportDate !== null) report.reportDate = toDateString(row.reportDate);
  return report;
}

/**
 * Separa los resultados en la próxima fecha y el historial.
 *
 * - `history`: los ya presentados (con BPA real), del más reciente al más antiguo.
 * - `next`: el primero todavía sin BPA real con fecha de presentación de hoy en adelante (el más
 *   próximo); `null` si no hay ninguno. Una fila sin BPA real y con la fecha ya pasada no es "lo
 *   próximo" (el dato real aún no ha llegado) y no sale en ninguna de las dos listas.
 *
 * @param today Hoy, en formato `YYYY-MM-DD` (UTC).
 */
export function splitEarnings(
  rows: readonly EarningsDbRow[],
  today: string,
): { next: EarningsReport | null; history: EarningsReport[] } {
  const reports = rows.map(toEarningsReport);
  const history = reports
    .filter((report) => report.epsActual !== null)
    .sort((a, b) => b.fiscalYear - a.fiscalYear || b.fiscalQuarter - a.fiscalQuarter);
  const upcoming = reports
    .filter(
      (report) =>
        report.epsActual === null && report.reportDate !== undefined && report.reportDate >= today,
    )
    .sort((a, b) => (a.reportDate as string).localeCompare(b.reportDate as string));
  return { next: upcoming[0] ?? null, history };
}

/** Las recomendaciones de un mes en la forma del contrato. */
export function toRecommendationTrend(row: RecommendationDbRow): RecommendationTrend {
  return {
    period: toDateString(row.period),
    strongBuy: row.strongBuy,
    buy: row.buy,
    hold: row.hold,
    sell: row.sell,
    strongSell: row.strongSell,
  };
}
