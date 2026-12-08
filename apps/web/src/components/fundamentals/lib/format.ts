import type { FiscalPeriod, PeriodType, StatementItemUnit } from '@invertir/shared';
import { NO_VALUE, formatNumber, formatPercent, formatVolume } from '@/lib/format';

const NBSP = ' ';

/**
 * Valor de una partida de un estado financiero en la tabla:
 *
 * - importes y acciones, en MILLONES (la tabla lo dice en su encabezado), con los MISMOS
 *   decimales en toda la tabla (`millionsDecimals`: 0 o 1, ver `millionsDecimalsFor`);
 * - importes por acción, con 2 decimales;
 * - sin dato (`null`), "—".
 */
export function formatStatementValue(
  value: number | null | undefined,
  unit: StatementItemUnit,
  millionsDecimals = 0,
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_VALUE;
  if (unit === 'perShare') return formatNumber(value, { decimals: 2 });
  return formatNumber(value / 1e6, { decimals: millionsDecimals });
}

/** Importe en formato compacto para los ejes (`34.6 mil M`, `812 M`); "—" si no hay dato. */
export function formatCompactAmount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_VALUE;
  return formatVolume(value);
}

/** Importe en millones para las marcas de un eje (`34,639`; `2.5`), sin la unidad: las marcas son redondas. */
export function formatMillionsAxis(value: number): string {
  return formatNumber(value / 1e6);
}

/** Importe en millones con sus unidades y los decimales de su tabla, para el tooltip (`34,639 M`). */
export function formatMillionsDetail(value: number, decimals = 0): string {
  return `${formatNumber(value / 1e6, { decimals })}${NBSP}M`;
}

/** Múltiplo ("veces"): `46.7×`; "—" si no hay dato. */
export function formatMultiple(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_VALUE;
  return `${formatNumber(value, { decimals: 1 })}×`;
}

/**
 * Fracción como porcentaje: `0.2865` es `28.7%`. La API da los porcentajes como FRACCIÓN, no como
 * porcentaje. Con `signed` lleva el signo (`+7.1%`).
 */
export function formatFraction(
  fraction: number | null | undefined,
  { signed = false, decimals = 1 }: { signed?: boolean; decimals?: number } = {},
): string {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return NO_VALUE;
  return formatPercent(fraction * 100, { signed, decimals });
}

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

/** Cierre del año fiscal en texto: `0926` es "26 de septiembre". Con un formato inválido, `null`. */
export function fiscalYearEndText(mmdd: string | null | undefined): string | null {
  const match = typeof mmdd === 'string' ? /^(\d{2})(\d{2})$/.exec(mmdd.trim()) : null;
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const name = MONTHS[month - 1];
  if (!name || day < 1 || day > 31) return null;
  return `${day} de ${name}`;
}

/** Nombre de un periodo fiscal: "FY 2025" (anual) o "T3 2026" (trimestre). */
export function periodLabel(fiscalYear: number, fiscalPeriod: FiscalPeriod): string {
  return fiscalPeriod === 'FY'
    ? `FY ${fiscalYear}`
    : `${fiscalPeriod.replace('Q', 'T')} ${fiscalYear}`;
}

/** Nombre corto de un periodo para el eje de un gráfico: "2025" (anual) o "T3 26" (trimestre). */
export function periodShortLabel(
  fiscalYear: number,
  fiscalPeriod: FiscalPeriod,
  periodType: PeriodType,
): string {
  if (periodType === 'annual' || fiscalPeriod === 'FY') return String(fiscalYear);
  return `${fiscalPeriod.replace('Q', 'T')} ${String(fiscalYear).slice(-2)}`;
}

/**
 * La URL de un sitio web si es `http` o `https` (y solo entonces); otro protocolo (`javascript:`,
 * `data:`…) o un texto que no es una URL da `null`. Sirve para no enlazar lo que no se debe.
 */
export function safeWebUrl(value: string | null | undefined): URL | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** Enlace a los informes de una empresa en la SEC (EDGAR), a partir de su CIK. */
export function secFilingsUrl(cik: string): string {
  const digits = cik.replace(/\D/g, '');
  return `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${digits}&type=10-&dateb=&owner=include&count=40`;
}

/** Sorpresa del BPA en porcentaje: (real − estimado) / |estimado|. `null` sin alguno de los dos o con estimado cero. */
export function epsSurprisePercent(
  actual: number | null | undefined,
  estimate: number | null | undefined,
): number | null {
  if (typeof actual !== 'number' || typeof estimate !== 'number') return null;
  if (!Number.isFinite(actual) || !Number.isFinite(estimate) || estimate === 0) return null;
  return ((actual - estimate) / Math.abs(estimate)) * 100;
}

const monthFormat = new Intl.DateTimeFormat('es-MX', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** Mes de una fecha `YYYY-MM-DD` ("dic 2026"); con una fecha inválida, "—". */
export function monthLabel(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? NO_VALUE : monthFormat.format(date);
}
