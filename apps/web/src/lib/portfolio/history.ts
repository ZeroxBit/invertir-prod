import type { PortfolioHistoryPoint } from '@invertir/shared';
import { formatSessionDate } from '@/lib/format';

/** Un punto del gráfico: el tiempo (segundos Unix, 00:00 UTC de la sesión) y los dos valores. */
export interface HistoryRow {
  time: number;
  date: string;
  /** Valor del portafolio; `null` es un hueco (nunca un cero). */
  value: number | null;
  /** Capital neto aportado; `null` es un hueco. */
  netContributed: number | null;
}

/** `YYYY-MM-DD` → segundos Unix a las 00:00 UTC; `null` si la fecha no es válida. */
export function dateToUnix(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(ms) ? null : ms / 1000;
}

const finite = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * Prepara la serie para el gráfico: fechas inválidas o repetidas se descartan, queda en orden
 * ascendente (lo que pide la librería) y lo que no es un número queda como `null` (un hueco).
 */
export function historyRows(points: readonly PortfolioHistoryPoint[]): HistoryRow[] {
  const rows = new Map<number, HistoryRow>();
  for (const point of points) {
    const time = dateToUnix(point.date);
    if (time === null) continue;
    rows.set(time, {
      time,
      date: point.date,
      value: finite(point.value),
      netContributed: finite(point.netContributed),
    });
  }
  return [...rows.values()].sort((a, b) => a.time - b.time);
}

/** `true` si ninguna fila tiene valor del portafolio ni capital aportado. */
export function hasNoNumbers(rows: readonly HistoryRow[]): boolean {
  return rows.every((row) => row.value === null && row.netContributed === null);
}

/** Lo que se dibuja de un campo: el valor del portafolio o el capital aportado. */
export type HistoryField = 'value' | 'netContributed';

/** Un punto con dato: tiempo en segundos Unix y valor. */
export interface HistoryPoint {
  time: number;
  value: number;
}

/**
 * Parte la serie de un campo en tramos CONTINUOS: cada tramo es una racha de filas seguidas con
 * dato. Un hueco (`null`) corta el tramo y empieza otro después.
 *
 * Es necesario porque Lightweight Charts (5.3) no corta la línea en un hueco: los puntos "solo
 * time" entran en el eje del tiempo pero se quitan de las filas de la serie, y la línea une las
 * filas que quedan con un segmento recto, sin mirar cuántas fechas hay entre ellas. Cada tramo
 * va en su propia serie y así no hay nada que una dos tramos.
 */
export function historySegments(
  rows: readonly HistoryRow[],
  field: HistoryField,
): HistoryPoint[][] {
  const segments: HistoryPoint[][] = [];
  let current: HistoryPoint[] | null = null;
  for (const row of rows) {
    const value = row[field];
    if (value === null) {
      current = null;
      continue;
    }
    if (!current) {
      current = [];
      segments.push(current);
    }
    current.push({ time: row.time, value });
  }
  return segments;
}

/** Una racha de fechas seguidas sin dato de un campo. */
export interface HistoryGap {
  /** Primera y última fecha (`YYYY-MM-DD`) de la racha. */
  from: string;
  to: string;
  /** Fechas de la racha. */
  count: number;
}

/** Rachas de fechas sin dato de un campo (las que `historySegments` deja sin dibujar). */
export function historyGaps(rows: readonly HistoryRow[], field: HistoryField): HistoryGap[] {
  const gaps: HistoryGap[] = [];
  let current: HistoryGap | null = null;
  for (const row of rows) {
    if (row[field] !== null) {
      current = null;
    } else if (current) {
      current.to = row.date;
      current.count += 1;
    } else {
      current = { from: row.date, to: row.date, count: 1 };
      gaps.push(current);
    }
  }
  return gaps;
}

/**
 * Nota bajo el gráfico para las fechas sin dato de una línea ("Faltan precios históricos del 3 dic
 * 2026 al 12 jun 2027 (131 fechas): ahí el valor no se dibuja."), o `null` si no hay huecos.
 */
export function describeGaps(
  gaps: readonly HistoryGap[],
  missing: string,
  consequence: string,
): string | null {
  const [only] = gaps;
  if (!only) return null;
  const total = gaps.reduce((sum, gap) => sum + gap.count, 0);
  if (gaps.length > 1) {
    return `Faltan ${missing} en ${gaps.length} tramos (${total} fechas en total): ${consequence}`;
  }
  if (only.count === 1) {
    return `Faltan ${missing} el ${formatSessionDate(only.from)}: ${consequence}`;
  }
  return `Faltan ${missing} del ${formatSessionDate(only.from)} al ${formatSessionDate(only.to)} (${only.count} fechas): ${consequence}`;
}
