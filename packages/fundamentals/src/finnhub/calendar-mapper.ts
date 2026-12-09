import { isValidSymbol, normalizeSymbol } from '@invertir/shared';

import { isRecord } from '../internal/http';

/**
 * Filas que devuelve como mucho `/calendar/earnings` por consulta. Con más resultados, Finnhub se
 * queda con las de fecha más lejana y pierde, sin avisar, las primeras fechas del rango.
 */
export const FINNHUB_CALENDAR_MAX_ROWS = 1500;

/** Momento de la sesión: antes de la apertura, tras el cierre o durante la sesión. */
export type FinnhubCalendarHour = 'bmo' | 'amc' | 'dmh';

/** Presentación de resultados de una empresa en un día, limpia (ver {@link mapEarningsCalendar}). */
export interface FinnhubCalendarEvent {
  /** Símbolo normalizado y válido (`AAPL`, `BF.B`). */
  symbol: string;
  /** Día de calendario (`YYYY-MM-DD`, el de Nueva York), dentro del rango pedido. */
  date: string;
  /** `bmo` (antes de la apertura), `amc` (tras el cierre), `dmh` (durante la sesión) o `null` (el 60 %). */
  hour: FinnhubCalendarHour | null;
  /** Año fiscal (1990 a 2100); `null` si falta o no es creíble. */
  fiscalYear: number | null;
  /** Trimestre fiscal (1 a 4); `null` si falta o no es creíble. */
  fiscalQuarter: number | null;
  /** BPA estimado, en la misma moneda que los ingresos. */
  epsEstimate: number | null;
  /** BPA real, en la misma moneda que los ingresos; `null` mientras no se haya presentado. */
  epsActual: number | null;
  /**
   * Ingresos estimados, en la moneda en que informa la empresa: casi siempre dólares, pero las ADR
   * pueden usar la suya (las chinas, yuanes); Finnhub no indica cuál.
   */
  revenueEstimate: number | null;
  /**
   * Ingresos reales, en la moneda en que informa la empresa: casi siempre dólares, pero las ADR
   * pueden usar la suya (las chinas, yuanes); Finnhub no indica cuál.
   */
  revenueActual: number | null;
}

/** Resultado de `getEarningsCalendar`. */
export interface FinnhubEarningsCalendar {
  /** Eventos limpios, sin duplicados, por fecha ascendente y luego por símbolo. */
  events: FinnhubCalendarEvent[];
  /** Filas crudas que mandó Finnhub (antes de descartar y quitar duplicados). */
  received: number;
  /**
   * `true` si `received` llegó al tope ({@link FINNHUB_CALENDAR_MAX_ROWS}): es probable que falten
   * las primeras fechas del rango. Quien llama debe partir el rango en trozos más cortos.
   */
  truncated: boolean;
}

/** Rango de días (`YYYY-MM-DD`, ambos incluidos) con el que se filtran las filas. */
export interface CalendarDayRange {
  from: string;
  to: string;
}

const HOURS: ReadonlySet<string> = new Set<FinnhubCalendarHour>(['bmo', 'amc', 'dmh']);
const MIN_FISCAL_YEAR = 1990;
const MAX_FISCAL_YEAR = 2100;
/** Más largo que esto no es un número de Finnhub: ni se mira. */
const MAX_NUMBER_TEXT = 40;
const NUMERIC_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const DAY_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** Número finito, también si viene como texto numérico (`"1.5"`, `"3e9"`); si no, `null`. */
function toFinite(value: unknown): number | null {
  let number: number;
  if (typeof value === 'number') {
    number = value;
  } else if (typeof value === 'string') {
    const text = value.trim();
    if (text.length > MAX_NUMBER_TEXT || !NUMERIC_TEXT.test(text)) return null;
    number = Number(text);
  } else {
    return null;
  }
  if (!Number.isFinite(number)) return null;
  return number === 0 ? 0 : number; // sin -0
}

function toIntegerInRange(value: unknown, min: number, max: number): number | null {
  const number = toFinite(value);
  return number !== null && Number.isInteger(number) && number >= min && number <= max
    ? number
    : null;
}

/** Ingresos: un valor negativo no es creíble. */
function toRevenue(value: unknown): number | null {
  const number = toFinite(value);
  return number !== null && number >= 0 ? number : null;
}

function toHour(value: unknown): FinnhubCalendarHour | null {
  if (typeof value !== 'string') return null;
  const hour = value.trim().toLowerCase();
  return HOURS.has(hour) ? (hour as FinnhubCalendarHour) : null;
}

/** Día `YYYY-MM-DD` que existe en el calendario (rechaza `2026-02-30` y los 29 de febrero sin bisiesto). */
function toDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const match = DAY_TEXT.exec(text);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const lastDay = month === 2 && leap ? 29 : (DAYS_IN_MONTH[month - 1] as number);
  return day <= lastDay ? text : null;
}

/**
 * Convierte una fila de `/calendar/earnings`. `undefined` (la descarta, sin lanzar) si no es un
 * objeto, si el símbolo no es válido tras normalizarlo, o si la fecha no es un día real dentro de
 * `range`. El resto de campos que no valen salen como `null`.
 */
export function mapCalendarEvent(
  row: unknown,
  range: CalendarDayRange,
): FinnhubCalendarEvent | undefined {
  if (!isRecord(row) || typeof row.symbol !== 'string') return undefined;
  const symbol = normalizeSymbol(row.symbol);
  if (!isValidSymbol(symbol)) return undefined;
  const date = toDay(row.date);
  if (date === null || date < range.from || date > range.to) return undefined;
  return {
    symbol,
    date,
    hour: toHour(row.hour),
    fiscalYear: toIntegerInRange(row.year, MIN_FISCAL_YEAR, MAX_FISCAL_YEAR),
    fiscalQuarter: toIntegerInRange(row.quarter, 1, 4),
    epsEstimate: toFinite(row.epsEstimate),
    epsActual: toFinite(row.epsActual),
    revenueEstimate: toRevenue(row.revenueEstimate),
    revenueActual: toRevenue(row.revenueActual),
  };
}

/** Datos de una fila: cada real vale 2 y cada estimado 1. */
function dataScore(event: FinnhubCalendarEvent): number {
  return (
    (event.epsActual === null ? 0 : 2) +
    (event.revenueActual === null ? 0 : 2) +
    (event.epsEstimate === null ? 0 : 1) +
    (event.revenueEstimate === null ? 0 : 1)
  );
}

/** ¿`candidate` gana a `current`? Más datos; a igualdad, (año, trimestre) mayor; si no, no. */
function beats(candidate: FinnhubCalendarEvent, current: FinnhubCalendarEvent): boolean {
  const byScore = dataScore(candidate) - dataScore(current);
  if (byScore !== 0) return byScore > 0;
  const byYear = (candidate.fiscalYear ?? -1) - (current.fiscalYear ?? -1);
  if (byYear !== 0) return byYear > 0;
  return (candidate.fiscalQuarter ?? -1) > (current.fiscalQuarter ?? -1);
}

function compareEvents(a: FinnhubCalendarEvent, b: FinnhubCalendarEvent): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.symbol !== b.symbol) return a.symbol < b.symbol ? -1 : 1;
  return 0;
}

/**
 * Convierte la lista cruda de `/calendar/earnings`.
 *
 * - Descarta las filas sin símbolo válido o sin una fecha real dentro de `range`.
 * - Con varias filas del mismo (símbolo, día) se queda con una: la de más datos (cada real vale 2 y
 *   cada estimado 1); a igualdad, la de (año, trimestre) fiscal mayor; a igualdad, la primera.
 * - Ordena por fecha ascendente y luego por símbolo.
 * - `received` son las filas crudas y `truncated` indica que llegaron al tope de Finnhub
 *   ({@link FINNHUB_CALENDAR_MAX_ROWS}).
 */
export function mapEarningsCalendar(
  rows: readonly unknown[],
  range: CalendarDayRange,
): FinnhubEarningsCalendar {
  const best = new Map<string, FinnhubCalendarEvent>();
  for (const row of rows) {
    const event = mapCalendarEvent(row, range);
    if (event === undefined) continue;
    const key = `${event.date}|${event.symbol}`;
    const current = best.get(key);
    if (current === undefined || beats(event, current)) best.set(key, event);
  }
  return {
    events: [...best.values()].sort(compareEvents),
    received: rows.length,
    truncated: rows.length >= FINNHUB_CALENDAR_MAX_ROWS,
  };
}
