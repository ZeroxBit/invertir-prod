import { symbolToSlug } from '@invertir/shared';
import { toIsoDate } from './dates';
import { HISTORY_INTERVAL_FILE_WORDS, type HistoryInterval } from './history-params';
import type { HistoryRow } from './history';

/** Marca de orden de bytes UTF-8: sin ella, Excel abre el CSV con los acentos rotos. */
export const CSV_BOM = '﻿';

/** Separador de líneas del CSV (el que esperan Excel y la mayoría de herramientas). */
const EOL = '\r\n';

/** Escapa un campo: lo entrecomilla si lleva coma, comillas o saltos de línea. */
export function csvEscape(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Fecha de una vela en ISO (`2026-12-01`), a partir de su `time` en segundos Unix. */
const dateOf = (time: number): string => toIsoDate(new Date(time * 1000));

export interface CsvOptions {
  /** Incluye la columna de volumen (se omite si todo el volumen es 0). */
  includeVolume: boolean;
}

/**
 * Contenido del CSV de históricos, de la vela más antigua a la más reciente (el orden de análisis;
 * la tabla de la web va al revés).
 *
 * - Empieza con el BOM de UTF-8 (para Excel) y termina con un salto de línea.
 * - Columnas en español: `Fecha,Apertura,Máximo,Mínimo,Cierre,Cambio %[,Volumen]`.
 * - Fecha ISO (`YYYY-MM-DD`), punto decimal y sin separador de miles; el cambio, con 2 decimales y
 *   vacío en la primera fila (no tiene cierre anterior).
 */
export function buildHistoryCsv(
  rows: readonly HistoryRow[],
  { includeVolume }: CsvOptions,
): string {
  const header = ['Fecha', 'Apertura', 'Máximo', 'Mínimo', 'Cierre', 'Cambio %'];
  if (includeVolume) header.push('Volumen');

  const lines = rows.map((row) => {
    const cells = [
      dateOf(row.time),
      String(row.open),
      String(row.high),
      String(row.low),
      String(row.close),
      row.changePercent === null ? '' : row.changePercent.toFixed(2),
    ];
    if (includeVolume) cells.push(String(Math.round(row.volume)));
    return cells.map(csvEscape).join(',');
  });

  return CSV_BOM + [header.map(csvEscape).join(','), ...lines].join(EOL) + EOL;
}

/**
 * Nombre del archivo: `AAPL_diario_2026-09-01_2026-12-01.csv`. El símbolo va como en la URL
 * (`EUR/USD` → `EUR_USD`) y se descarta cualquier carácter que no sea seguro en un nombre.
 */
export function csvFileName(
  symbol: string,
  interval: HistoryInterval,
  from: string,
  to: string,
): string {
  const safe = (text: string) => text.replace(/[^A-Za-z0-9._-]/g, '');
  return `${safe(symbolToSlug(symbol))}_${HISTORY_INTERVAL_FILE_WORDS[interval]}_${safe(from)}_${safe(to)}.csv`;
}
