import type { InstrumentType } from './market';

/**
 * Contratos del calendario de resultados (Fase 6B). Lo da Finnhub (`/calendar/earnings`), solo de
 * EE.UU.: una fila por empresa y día, con la hora, el periodo fiscal y el BPA y los ingresos
 * estimados y reales. El worker lo descarga cada {@link EARNINGS_CALENDAR_REFRESH_MINUTES} minutos
 * y lo guarda en la BD, que es la fuente de verdad.
 *
 * Las fechas son DÍAS DE CALENDARIO (`YYYY-MM-DD`, el día de Nueva York), no instantes: se muestran
 * tal cual y nunca pasan por una zona horaria. Por eso este archivo incluye aritmética de fechas de
 * calendario sin `Date` ({@link addCalendarDays}, {@link weekStart}).
 */

/**
 * Momento de la sesión en que una empresa presenta resultados, en orden cronológico: `bmo` (antes de
 * la apertura), `dmh` (durante la sesión) y `amc` (tras el cierre). Coincide con el enum
 * `earnings_hour` de la BD.
 */
export const EARNINGS_HOURS = ['bmo', 'dmh', 'amc'] as const;

/** Momento de la sesión en que se presentan resultados. */
export type EarningsHour = (typeof EARNINGS_HOURS)[number];

/**
 * Estados de la descarga del calendario (coinciden con el enum `calendar_state` de la BD):
 * - `pending`: todavía no se ha descargado.
 * - `loading`: el worker lo está descargando.
 * - `ready`: hay datos.
 * - `unavailable`: no se puede descargar (por ejemplo, falta la clave de Finnhub); el motivo va en
 *   `message`.
 * - `error`: la descarga falló; se reintenta.
 */
export const CALENDAR_STATUSES = ['pending', 'loading', 'ready', 'unavailable', 'error'] as const;

/** Estado de la descarga del calendario. */
export type CalendarStatus = (typeof CALENDAR_STATUSES)[number];

/** Días hacia atrás (desde hoy) que se descargan del calendario. */
export const EARNINGS_CALENDAR_PAST_DAYS = 21;

/** Días hacia adelante (desde hoy) que se descargan del calendario. */
export const EARNINGS_CALENDAR_FUTURE_DAYS = 91;

/** Días hacia atrás que se conservan los resultados; las filas más viejas las borra el worker. */
export const EARNINGS_CALENDAR_RETENTION_DAYS = 90;

/** Cada cuántos minutos el worker vuelve a descargar el calendario. */
export const EARNINGS_CALENDAR_REFRESH_MINUTES = 60;

/**
 * Días que puede abarcar como máximo un rango pedido a la API, contando el primero y el último
 * (`from` y `to` incluidos): de `2026-12-01` a `2026-12-31` son 31 días.
 */
export const EARNINGS_CALENDAR_MAX_RANGE_DAYS = 31;

/** Resultados de una empresa en un día, como los muestra el calendario. */
export interface EarningsCalendarItem {
  /** Símbolo de la empresa (por ejemplo, `AAPL`). */
  symbol: string;
  /** Día de los resultados en Nueva York, en formato `YYYY-MM-DD` (día de calendario, no un instante). */
  date: string;
  /** Momento de la sesión, o `null` si la fuente no lo da (en torno al 60 % de las filas). */
  hour: EarningsHour | null;
  /** Año fiscal, o `null` si no se conoce. */
  fiscalYear: number | null;
  /** Trimestre fiscal (de 1 a 4), o `null` si no se conoce. */
  fiscalQuarter: number | null;
  /** BPA estimado por los analistas, o `null` si no hay estimación. Misma moneda que los ingresos. */
  epsEstimate: number | null;
  /** BPA real, o `null` si todavía no se presentan los resultados. Misma moneda que los ingresos. */
  epsActual: number | null;
  /**
   * Ingresos estimados, en la moneda en que informa la empresa: casi siempre dólares, pero las ADR
   * pueden usar la suya (las chinas, yuanes); Finnhub no indica cuál. `null` si no hay estimación.
   */
  revenueEstimate: number | null;
  /**
   * Ingresos reales, en la moneda en que informa la empresa: casi siempre dólares, pero las ADR
   * pueden usar la suya (las chinas, yuanes); Finnhub no indica cuál. `null` si todavía no se
   * presentan los resultados.
   */
  revenueActual: number | null;
  /** Nombre y tipo del instrumento, o `null` si la empresa no está en el catálogo. */
  instrument: { name: string; type: InstrumentType } | null;
  /** `true` si la empresa es un favorito o tiene una posición abierta en el portafolio. */
  mine: boolean;
}

/** Estado de la descarga del calendario. */
export interface EarningsCalendarState {
  /** Estado de la descarga. */
  status: CalendarStatus;
  /** Motivo legible cuando el estado es `unavailable` o `error`; `null` en el resto. */
  message: string | null;
  /** Última descarga completa y correcta, en formato ISO 8601, o `null` si todavía no hay ninguna. */
  updatedAt: string | null;
  /** `true` si el worker está descargando el calendario ahora mismo. */
  refreshing: boolean;
}

/** Parámetros de consulta de `GET /calendar/earnings`. */
export interface EarningsCalendarQuery {
  /** Primer día del rango (inclusive), en formato `YYYY-MM-DD`. */
  from?: string;
  /** Último día del rango (inclusive), en formato `YYYY-MM-DD`. El rango no puede pasar de {@link EARNINGS_CALENDAR_MAX_RANGE_DAYS} días. */
  to?: string;
  /** Solo los resultados de esta empresa. */
  symbol?: string;
}

/** Respuesta de `GET /calendar/earnings`. */
export interface EarningsCalendarResponse {
  /** Primer día del rango devuelto, en formato `YYYY-MM-DD`. */
  from: string;
  /** Último día del rango devuelto, en formato `YYYY-MM-DD`. */
  to: string;
  /** Resultados del rango, ordenados con {@link compareEarningsItems}. */
  items: EarningsCalendarItem[];
  /** Días para los que hay datos descargados (`null` si todavía no hay ninguno). */
  coverage: { from: string | null; to: string | null };
  /** Estado de la descarga. */
  state: EarningsCalendarState;
}

/**
 * Sorpresa de los resultados como fracción: `(real − estimado) / |estimado|`. `0,1` es un 10 % mejor
 * que lo esperado. Con un estimado negativo se divide entre su valor absoluto, así que un resultado
 * mejor (menos pérdida) siempre da una sorpresa positiva.
 *
 * Devuelve `null` si falta alguno de los dos, si el estimado es 0 (no se puede dividir) o si algún
 * valor, o el resultado, no es un número finito.
 *
 * @example
 * earningsSurprise(1.1, 1); // 0.10000000000000009 (≈ +10 %)
 * earningsSurprise(-0.5, -1); // 0.5 (pierde la mitad de lo esperado)
 * earningsSurprise(1, 0); // null
 */
export function earningsSurprise(
  actual: number | null | undefined,
  estimate: number | null | undefined,
): number | null {
  if (actual === null || actual === undefined || estimate === null || estimate === undefined) {
    return null;
  }
  if (!Number.isFinite(actual) || !Number.isFinite(estimate) || estimate === 0) return null;
  const surprise = (actual - estimate) / Math.abs(estimate);
  return Number.isFinite(surprise) ? surprise : null;
}

/** Lo que usa {@link compareEarningsItems} de cada fila. */
export type EarningsSortKey = Pick<
  EarningsCalendarItem,
  'date' | 'hour' | 'revenueEstimate' | 'symbol'
>;

/** Posición de una hora en el orden de la sesión; sin hora va al final. */
function hourRank(hour: EarningsHour | null): number {
  return hour === null ? EARNINGS_HOURS.length : EARNINGS_HOURS.indexOf(hour);
}

/** Ingresos estimados válidos, o `null` si faltan o no son un número finito. */
function finiteRevenue(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value : null;
}

/**
 * Función de orden del calendario (para `Array.prototype.sort`). Primero por fecha; dentro de un día,
 * por momento de la sesión (en el orden de {@link EARNINGS_HOURS}; sin hora, al final); luego por
 * ingresos estimados de mayor a menor (sin estimación, al final) y, por último, por símbolo.
 */
export function compareEarningsItems(a: EarningsSortKey, b: EarningsSortKey): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;

  const hourDiff = hourRank(a.hour) - hourRank(b.hour);
  if (hourDiff !== 0) return hourDiff;

  const revenueA = finiteRevenue(a.revenueEstimate);
  const revenueB = finiteRevenue(b.revenueEstimate);
  if (revenueA !== revenueB) {
    if (revenueA === null) return 1;
    if (revenueB === null) return -1;
    return revenueB - revenueA;
  }

  if (a.symbol === b.symbol) return 0;
  return a.symbol < b.symbol ? -1 : 1;
}

// ---------------------------------------------------------------------------------------------
// Fechas de calendario (texto `YYYY-MM-DD`, sin zona horaria)
// ---------------------------------------------------------------------------------------------

const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

interface CivilDate {
  year: number;
  month: number;
  day: number;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** Descompone una fecha `YYYY-MM-DD` real (años 0001 a 9999); `null` si no lo es. */
function parseCalendarDate(text: string): CivilDate | null {
  const match = CALENDAR_DATE_PATTERN.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return { year, month, day };
}

/** Días desde 1970-01-01 (negativos antes) de una fecha del calendario gregoriano. */
function toDayNumber({ year, month, day }: CivilDate): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

/** Fecha del calendario gregoriano que corresponde a un número de días desde 1970-01-01. */
function fromDayNumber(dayNumber: number): CivilDate {
  const z = dayNumber + 719468;
  const era = Math.floor(z / 146097);
  const dayOfEra = z - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36524) -
      Math.floor(dayOfEra / 146096)) /
      365,
  );
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthPart = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthPart + 2) / 5) + 1;
  const month = monthPart < 10 ? monthPart + 3 : monthPart - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return { year, month, day };
}

function formatCalendarDate({ year, month, day }: CivilDate): string {
  const pad = (value: number, length: number) => String(value).padStart(length, '0');
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/**
 * Indica si un valor es una fecha de calendario real en formato `YYYY-MM-DD` (años 0001 a 9999).
 * Rechaza las que no existen (`2026-02-30`, `2025-02-29`) y cualquier otro formato (con hora, sin
 * ceros, con espacios).
 */
export function isCalendarDate(value: unknown): value is string {
  return typeof value === 'string' && parseCalendarDate(value) !== null;
}

/** Descompone una fecha o lanza un error en español si no es válida. */
function requireCalendarDate(date: string): CivilDate {
  const parsed = parseCalendarDate(date);
  if (!parsed) {
    throw new Error(`Fecha de calendario inválida: "${date}" (se esperaba YYYY-MM-DD)`);
  }
  return parsed;
}

/**
 * Suma (o resta, si es negativo) días a una fecha de calendario `YYYY-MM-DD`, sin pasar por una zona
 * horaria ni por `Date`: no hay desfases por horario de verano.
 *
 * @example
 * addCalendarDays('2026-12-31', 1); // '2027-01-01'
 * addCalendarDays('2024-02-28', 2); // '2024-03-01' (2024 es bisiesto)
 * addCalendarDays('2026-03-01', -1); // '2026-02-28'
 *
 * @throws {Error} Si la fecha no es válida, si `days` no es un entero o si el resultado se sale de los
 * años 0001 a 9999.
 */
export function addCalendarDays(date: string, days: number): string {
  const parsed = requireCalendarDate(date);
  if (!Number.isInteger(days)) {
    throw new Error(`Número de días inválido: ${String(days)} (se esperaba un entero)`);
  }
  const result = fromDayNumber(toDayNumber(parsed) + days);
  if (result.year < 1 || result.year > 9999) {
    throw new Error(`El resultado de sumar ${days} días a ${date} se sale de los años 0001 a 9999`);
  }
  return formatCalendarDate(result);
}

/**
 * Lunes de la semana de una fecha de calendario (la semana va de lunes a domingo): el domingo
 * `2026-12-13` da `2026-12-07` y el propio lunes se devuelve igual.
 *
 * @throws {Error} Si la fecha no es válida.
 */
export function weekStart(date: string): string {
  const dayNumber = toDayNumber(requireCalendarDate(date));
  // 1970-01-01 fue jueves: `(dayNumber + 4) % 7` es 0 en domingo, 1 en lunes... 6 en sábado.
  const dayOfWeek = (((dayNumber + 4) % 7) + 7) % 7;
  const sinceMonday = (dayOfWeek + 6) % 7;
  return formatCalendarDate(fromDayNumber(dayNumber - sinceMonday));
}
