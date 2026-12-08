import type { EarningsReport, FinancialStatementRow, RecommendationTrend } from '@invertir/shared';
import { epsSurprisePercent, monthLabel, periodLabel } from './format';

export interface EarningsRow {
  key: string;
  /** "T3 2026". */
  label: string;
  /** Último día del trimestre (`YYYY-MM-DD`), si se conoce. */
  periodEnd: string | null;
  /** Día en que se presentaron los resultados, si se conoce. */
  reportDate: string | null;
  /** BPA estimado por los analistas (ajustado). */
  epsEstimate: number | null;
  /** BPA real según los analistas (ajustado). */
  epsActual: number | null;
  /** Sorpresa en porcentaje: (real − estimado) / |estimado|. */
  surprise: number | null;
  /** BPA diluido oficial de la SEC del mismo trimestre, o `null` si no se encuentra. */
  epsOfficial: number | null;
}

/**
 * BPA diluido oficial (SEC) de un trimestre de resultados. Se busca por año y trimestre fiscales
 * (`Q1` a `Q4`) en los trimestres de la SEC; si no hay, por la fecha de cierre del periodo (por si
 * la empresa y la fuente numeran el año fiscal de forma distinta).
 */
export function officialEps(
  report: Pick<EarningsReport, 'fiscalYear' | 'fiscalQuarter' | 'periodEnd'>,
  quarterRows: readonly FinancialStatementRow[],
): number | null {
  const byFiscal = quarterRows.find(
    (row) =>
      row.fiscalYear === report.fiscalYear && row.fiscalPeriod === `Q${report.fiscalQuarter}`,
  );
  const match =
    byFiscal ??
    (report.periodEnd ? quarterRows.find((row) => row.periodEnd === report.periodEnd) : undefined);
  return match?.income.epsDiluted ?? null;
}

/** Filas de la tabla de resultados, del más reciente al más antiguo (como llegan de la API). */
export function buildEarningsRows(
  history: readonly EarningsReport[],
  quarterRows: readonly FinancialStatementRow[],
): EarningsRow[] {
  return history.map((report) => ({
    key: `${report.fiscalYear}-Q${report.fiscalQuarter}`,
    label: periodLabel(report.fiscalYear, `Q${report.fiscalQuarter}` as 'Q1'),
    periodEnd: report.periodEnd ?? null,
    reportDate: report.reportDate ?? null,
    epsEstimate: report.epsEstimate,
    epsActual: report.epsActual,
    surprise: epsSurprisePercent(report.epsActual, report.epsEstimate),
    epsOfficial: officialEps(report, quarterRows),
  }));
}

/** Etiqueta corta de un trimestre para el eje: "T3 26". */
export function earningsAxisLabel(row: Pick<EarningsRow, 'label'>): string {
  const [quarter, year] = row.label.split(' ');
  return `${quarter} ${String(year).slice(-2)}`;
}

/** Recomendaciones de más antigua a más reciente (izquierda a derecha), con su mes y su total. */
export function recommendationPoints(trends: readonly RecommendationTrend[]) {
  return [...trends].reverse().map((trend) => ({
    ...trend,
    label: monthLabel(trend.period),
    total: trend.strongBuy + trend.buy + trend.hold + trend.sell + trend.strongSell,
  }));
}
