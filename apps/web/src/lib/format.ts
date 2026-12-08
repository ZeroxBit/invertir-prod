import { fromUnixSeconds, type InstrumentType } from '@invertir/shared';

/** Idioma y región de todos los formatos (español de México). */
export const LOCALE = 'es-MX';

/**
 * Zona horaria con la que se muestran las fechas si no se indica otra. Es UTC a propósito: el
 * servidor no conoce la zona del navegador y una zona fija "bonita" (como la de México) se
 * confundiría con la hora local de la persona. Para mostrar la hora del navegador usa `<LocalTime>`.
 */
export const DEFAULT_TIME_ZONE = 'UTC';

/** Texto que se muestra cuando no hay valor (`null`, `undefined`, `NaN` o fecha inválida). */
export const NO_VALUE = '—';

/** Espacio que no se parte entre el número y su unidad. */
const NBSP = ' ';

/** Códigos de divisa fiduciaria, para distinguir un par de divisas (`EUR/USD`) de uno cripto. */
const FIAT_CODES = new Set([
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'CHF',
  'CAD',
  'AUD',
  'NZD',
  'MXN',
  'CNY',
  'HKD',
  'SGD',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'CZK',
  'HUF',
  'TRY',
  'ZAR',
  'BRL',
  'INR',
  'KRW',
  'RUB',
  'ILS',
  'THB',
  'ARS',
  'CLP',
  'COP',
  'PEN',
]);

/** Tipo de instrumento deducido de un símbolo con barra: `EUR/USD` es divisa y `BTC/USD` cripto. */
export function inferInstrumentType(symbol: string | undefined): InstrumentType | undefined {
  const match = symbol ? /^([A-Z0-9]{2,10})\/([A-Z]{3,5})$/i.exec(symbol) : null;
  if (!match?.[1]) return undefined;
  return FIAT_CODES.has(match[1].toUpperCase()) ? 'forex' : 'crypto';
}

export interface PriceFormatOptions {
  /** Símbolo del instrumento; si falta `type`, se deduce de él si tiene barra (`EUR/USD`). */
  symbol?: string;
  /** Tipo de instrumento: decide los decimales. Tiene prioridad sobre `symbol`. */
  type?: InstrumentType;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Decimales con los que se muestra el precio de un instrumento:
 *
 * - divisas: 4, o 5 si cotiza por debajo de 10 (`1.08423`, `17.4521`);
 * - criptomonedas: 2 desde 1; por debajo de 1 más decimales (4 desde 0.01, 6 desde 0.0001, 8);
 * - el resto (acciones, ETF, índices…): 2.
 */
export function priceDecimals(value: number, { symbol, type }: PriceFormatOptions = {}): number {
  const kind = type ?? inferInstrumentType(symbol);
  const size = Math.abs(value);
  if (kind === 'forex') return size < 10 ? 5 : 4;
  if (kind === 'crypto') {
    if (size >= 1) return 2;
    if (size >= 0.01) return 4;
    if (size >= 0.0001) return 6;
    return 8;
  }
  return 2;
}

const numberFormats = new Map<string, Intl.NumberFormat>();

/** `Intl.NumberFormat` con caché: crearlos es caro y la portada formatea cientos de cifras. */
function numberFormat(key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(LOCALE, options);
    numberFormats.set(key, format);
  }
  return format;
}

function formatDecimal(value: number, decimals: number, signed = false): string {
  return numberFormat(`d|${decimals}|${signed}`, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    ...(signed ? { signDisplay: 'exceptZero' } : {}),
  }).format(value);
}

/** Los precios de Londres van en peniques: `GBX` no es un código ISO 4217 y `Intl` no lo formatea. */
const isPence = (currency: string): boolean => currency === 'GBX' || currency === 'GBp';

/**
 * Formatea un precio en es-MX con los decimales que corresponden al activo (ver
 * {@link priceDecimals}).
 *
 * - Acciones, ETF y cripto llevan la divisa: `USD 1,234.50`.
 * - Las divisas (pares como `EUR/USD`) son una tasa y van sin divisa: `1.08423`.
 * - `GBX` (peniques de Londres) se muestra como `61,531.50 GBX`, igual en toda la web.
 * - Una divisa que `Intl` no acepta no lanza error: se muestra el número y su código.
 * - Sin valor devuelve {@link NO_VALUE}.
 */
export function formatPrice(
  value: number | null | undefined,
  currency: string | null | undefined,
  options: PriceFormatOptions = {},
): string {
  if (!isFiniteNumber(value)) return NO_VALUE;
  const decimals = priceDecimals(value, options);
  const code = currency?.trim() ?? '';
  const kind = options.type ?? inferInstrumentType(options.symbol);

  if (kind === 'forex' || code === '') return formatDecimal(value, decimals);
  if (isPence(code)) return `${formatDecimal(value, decimals)}${NBSP}GBX`;

  try {
    return numberFormat(`c|${code}|${decimals}`, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value);
  } catch {
    return `${formatDecimal(value, decimals)}${NBSP}${code.toUpperCase()}`;
  }
}

export interface ChangeFormatOptions extends PriceFormatOptions {
  /** Precio del instrumento: da los decimales del cambio (un cambio de EUR/USD necesita 5). */
  price?: number | null;
  /** Decimales fijos; tienen prioridad sobre el resto. */
  decimals?: number;
}

/** Cambio absoluto con signo (`+1.23`, `-0.45`; el cero va sin signo). Sin valor, {@link NO_VALUE}. */
export function formatChange(
  value: number | null | undefined,
  options: ChangeFormatOptions = {},
): string {
  if (!isFiniteNumber(value)) return NO_VALUE;
  const reference = isFiniteNumber(options.price) ? options.price : value;
  const decimals = options.decimals ?? priceDecimals(reference, options);
  return formatDecimal(value, decimals, true);
}

export interface PercentFormatOptions {
  /** Decimales (por defecto 2). */
  decimals?: number;
  /** Con signo (`+0.66%`, por defecto) o sin él. */
  signed?: boolean;
}

/**
 * Porcentaje en es-MX. `value` está YA en porcentaje (`0.66` es 0.66 %, como `Quote.changePercent`),
 * no en fracción. Ejemplo: `+0.66%`.
 */
export function formatPercent(
  value: number | null | undefined,
  { decimals = 2, signed = true }: PercentFormatOptions = {},
): string {
  if (!isFiniteNumber(value)) return NO_VALUE;
  return `${formatDecimal(value, decimals, signed)}%`;
}

/** Número con separadores de miles es-MX y, por defecto, hasta 2 decimales (`1,234.5`). */
export function formatNumber(
  value: number | null | undefined,
  { decimals }: { decimals?: number } = {},
): string {
  if (!isFiniteNumber(value)) return NO_VALUE;
  if (decimals !== undefined) return formatDecimal(value, decimals);
  return numberFormat('n|2', { maximumFractionDigits: 2 }).format(value);
}

/** Unidades del formato compacto, de mayor a menor (en español: mil, millón, mil millones, billón). */
const COMPACT_UNITS = [
  { size: 1e12, suffix: 'B' },
  { size: 1e9, suffix: 'mil M' },
  { size: 1e6, suffix: 'M' },
  { size: 1e3, suffix: 'mil' },
] as const;

/**
 * Volumen en formato compacto: `1,234` → `1.2 mil`, `1,200,000` → `1.2 M`, `34,500,000,000` →
 * `34.5 mil M`. Por debajo de 1,000 se muestra el número entero. Sin valor, {@link NO_VALUE}.
 */
export function formatVolume(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return NO_VALUE;
  const size = Math.abs(value);
  const compact = numberFormat('v|1', { maximumFractionDigits: 1 });

  for (const [index, unit] of COMPACT_UNITS.entries()) {
    if (size < unit.size) continue;
    const scaled = Math.round((value / unit.size) * 10) / 10;
    // 999,950 redondea a 1000 mil: pasa a la unidad siguiente (1 M).
    const bigger = COMPACT_UNITS[index - 1];
    if (Math.abs(scaled) >= 1000 && bigger) {
      return `${compact.format(Math.round((value / bigger.size) * 10) / 10)}${NBSP}${bigger.suffix}`;
    }
    return `${compact.format(scaled)}${NBSP}${unit.suffix}`;
  }
  return numberFormat('v|0', { maximumFractionDigits: 0 }).format(value);
}

/** Fecha en cualquiera de las formas que usa la plataforma. */
export type DateInput = string | Date | number;

/**
 * Convierte a `Date`: un texto ISO 8601, un `Date` o un NÚMERO EN SEGUNDOS Unix (el `time` de
 * `Candle`, no milisegundos). Devuelve `null` si la fecha no es válida.
 */
export function toDate(value: DateInput): Date | null {
  const date =
    typeof value === 'number'
      ? fromUnixSeconds(value)
      : value instanceof Date
        ? value
        : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();

function dateFormat(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(LOCALE, options);
    dateFormats.set(key, format);
  }
  return format;
}

/**
 * Fecha de una sesión (`30 nov 2026`) para velas diarias, semanales y mensuales. Se muestra SIEMPRE
 * en UTC: su `time` son las 00:00 UTC de la fecha de la sesión y en una zona al oeste de Greenwich
 * saldría el día anterior.
 */
export function formatSessionDate(value: DateInput): string {
  const date = toDate(value);
  if (!date) return NO_VALUE;
  return dateFormat('session', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export interface DateTimeFormatOptions {
  /** Zona horaria IANA (por defecto UTC, {@link DEFAULT_TIME_ZONE}). */
  timeZone?: string;
  /** Añade la zona al final (`GMT-6`, `UTC`). */
  showTimeZone?: boolean;
}

/**
 * Fecha y hora (`30 nov 2026, 20:35`, formato de 24 horas) en la zona indicada, por defecto UTC.
 * Como la zona es fija, el servidor y el navegador dan el mismo texto; para mostrar la hora del
 * navegador usa `<LocalTime>`.
 */
export function formatDateTime(
  value: DateInput,
  { timeZone = DEFAULT_TIME_ZONE, showTimeZone = false }: DateTimeFormatOptions = {},
): string {
  const date = toDate(value);
  if (!date) return NO_VALUE;
  return dateFormat(`datetime|${timeZone}|${showTimeZone}`, {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(showTimeZone ? { timeZoneName: 'short' } : {}),
  }).format(date);
}

/** Solo la hora (`20:35`, 24 horas) en la zona indicada, por defecto UTC. */
export function formatTime(
  value: DateInput,
  { timeZone = DEFAULT_TIME_ZONE, showTimeZone = false }: DateTimeFormatOptions = {},
): string {
  const date = toDate(value);
  if (!date) return NO_VALUE;
  return dateFormat(`time|${timeZone}|${showTimeZone}`, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(showTimeZone ? { timeZoneName: 'short' } : {}),
  }).format(date);
}
