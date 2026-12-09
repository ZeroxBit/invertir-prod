import type { EarningsCalendarItem, EarningsHour } from '@invertir/shared';
import { earningsSurprise } from '@invertir/shared';
import {
  NO_VALUE,
  formatNumber,
  formatPercent,
  formatSessionDate,
  formatVolume,
} from '@/lib/format';

/** Momentos de la sesión, como títulos de grupo (`Antes de la apertura`). */
export const HOUR_TITLES: Record<EarningsHour, string> = {
  bmo: 'Antes de la apertura',
  dmh: 'Durante la sesión',
  amc: 'Tras el cierre',
};

/** Título del grupo de empresas cuya hora no está confirmada. */
export const NO_HOUR_TITLE = 'Sin hora confirmada';

/** Título del grupo de una hora (o de ninguna). */
export function hourTitle(hour: EarningsHour | null): string {
  return hour === null ? NO_HOUR_TITLE : HOUR_TITLES[hour];
}

/** Lo mismo en minúscula, para ir tras una fecha (`27 ene 2027 · tras el cierre`). */
function hourPhrase(hour: EarningsHour): string {
  return HOUR_TITLES[hour].toLowerCase();
}

/**
 * Periodo fiscal de la empresa: `T2 2027`. Sin trimestre pero con año, `FY 2027`; con solo el
 * trimestre, `T2`; sin nada, "—". Es el periodo FISCAL de cada empresa, no el trimestre natural.
 */
export function fiscalPeriodLabel(
  item: Pick<EarningsCalendarItem, 'fiscalQuarter' | 'fiscalYear'>,
): string {
  const { fiscalQuarter, fiscalYear } = item;
  if (fiscalQuarter !== null && fiscalYear !== null) return `T${fiscalQuarter} ${fiscalYear}`;
  if (fiscalQuarter !== null) return `T${fiscalQuarter}`;
  if (fiscalYear !== null) return `FY ${fiscalYear}`;
  return NO_VALUE;
}

/** BPA con dos decimales (`1.30`, `-0.45`); "—" si no hay dato. */
export function formatEps(value: number | null): string {
  return formatNumber(value, { decimals: 2 });
}

/** Ingresos en formato compacto (`94.5 mil M`, `812 M`); "—" si no hay dato. */
export function formatRevenue(value: number | null): string {
  return formatVolume(value);
}

/** Cómo se pinta una sorpresa: mejor (verde), peor (rojo) o igual a lo esperado. */
export type SurpriseTone = 'positive' | 'negative' | 'neutral';

export interface SurpriseDisplay {
  /** `+8.3%`, `-12%`: con signo y sin decimales a partir del 100 %. */
  text: string;
  tone: SurpriseTone;
}

/**
 * Sorpresa de unos resultados respecto a lo esperado, lista para pintar: `(real − estimado) /
 * |estimado|`, de modo que con un estimado negativo un resultado mejor (menos pérdida) sale en
 * positivo. `null` si falta el real o el estimado, o si el estimado es 0.
 */
export function surpriseDisplay(
  actual: number | null,
  estimate: number | null,
): SurpriseDisplay | null {
  const surprise = earningsSurprise(actual, estimate);
  if (surprise === null) return null;
  const decimals = Math.abs(surprise) >= 1 ? 0 : 1;
  const factor = 10 ** (decimals + 2);
  // El color sigue al número que se ve: un +0.04 % se muestra "0.0%" y no va en verde.
  const rounded = Math.round(surprise * factor) / factor;
  const text = formatPercent(surprise * 100, { decimals, signed: true });
  const tone: SurpriseTone = rounded > 0 ? 'positive' : rounded < 0 ? 'negative' : 'neutral';
  return { text, tone };
}

/**
 * La próxima presentación de resultados para la ficha: `27 ene 2027 · tras el cierre`, o solo la
 * fecha si no se conoce la hora. La fecha es un día de calendario y se escribe en UTC.
 */
export function nextEarningsLabel(item: Pick<EarningsCalendarItem, 'date' | 'hour'>): string {
  const date = formatSessionDate(item.date);
  return item.hour === null ? date : `${date} · ${hourPhrase(item.hour)}`;
}

/** ¿Tiene alguna estimación o resultado (BPA o ingresos)? Las que no, suelen ser empresas muy pequeñas. */
export function hasFigures(item: EarningsCalendarItem): boolean {
  return (
    item.epsEstimate !== null ||
    item.epsActual !== null ||
    item.revenueEstimate !== null ||
    item.revenueActual !== null
  );
}
