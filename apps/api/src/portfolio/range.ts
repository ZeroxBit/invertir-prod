import type { PortfolioRange } from '@invertir/shared';

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` de `date` más `days` días (negativos, hacia atrás). */
export function addDays(date: string, days: number): string {
  const result = new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS);
  return result.toISOString().slice(0, 10);
}

/**
 * `YYYY-MM-DD` de `date` más `months` meses (negativos, hacia atrás). Si el día no existe en el mes
 * de destino, se queda en el último (31 de marzo menos un mes es 28 de febrero).
 */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const result = new Date(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)));
  return result.toISOString().slice(0, 10);
}

/**
 * Primera fecha de un rango de la serie histórica, respecto a `today`: 1M, 3M, 6M, 1Y y 5Y restan
 * meses; `YTD` es el 1 de enero del año de `today`; `MAX` es `null` (desde la primera operación).
 */
export function rangeStart(range: PortfolioRange, today: string): string | null {
  switch (range) {
    case '1M':
      return addMonths(today, -1);
    case '3M':
      return addMonths(today, -3);
    case '6M':
      return addMonths(today, -6);
    case '1Y':
      return addMonths(today, -12);
    case '5Y':
      return addMonths(today, -60);
    case 'YTD':
      return `${today.slice(0, 4)}-01-01`;
    case 'MAX':
      return null;
  }
}
