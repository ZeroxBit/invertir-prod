import type { MoneyPair, PortfolioWarning, PortfolioWarningCode } from '@invertir/shared';
import { LOCALE, formatPrice } from '@/lib/format';

/** Lo que se escribe cuando falta un dato. Nunca se muestra un cero en su lugar. */
export const NO_DATA = 'Sin dato';

const moneyFormats = new Map<string, Intl.NumberFormat>();

function moneyFormat(currency: string, signed: boolean): Intl.NumberFormat {
  const key = `${currency}|${signed}`;
  let format = moneyFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(LOCALE, {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
      ...(signed ? { signDisplay: 'exceptZero' } : {}),
    });
    moneyFormats.set(key, format);
  }
  return format;
}

/**
 * Importe en la divisa base del portafolio (`USD 1,234.50`). Con `signed` lleva `+` o `-` (el cero,
 * ninguno): una ganancia o una pérdida nunca dependen solo del color. `null` es "Sin dato".
 */
export function formatMoney(
  value: number | null | undefined,
  currency: string,
  { signed = false }: { signed?: boolean } = {},
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_DATA;
  // Evita "-USD 0.00" por un redondeo de -0.004.
  const rounded = Math.abs(value) < 0.005 ? 0 : value;
  return moneyFormat(currency, signed).format(rounded);
}

/** Precio o costo en la divisa del instrumento (con sus decimales y `GBX` como peniques). */
export function formatLocalPrice(value: number | null | undefined, currency: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_DATA;
  return formatPrice(value, currency, { type: 'stock' });
}

/**
 * Porcentaje de una FRACCIÓN (`0.1234` es `12.34%`), con signo si se pide. `null` es "Sin dato".
 */
export function formatFractionPercent(
  fraction: number | null | undefined,
  { signed = false, decimals = 2 }: { signed?: boolean; decimals?: number } = {},
): string {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return NO_DATA;
  const percent = fraction * 100;
  const rounded = Math.abs(percent) < 0.5 * 10 ** -decimals ? 0 : percent;
  return `${new Intl.NumberFormat(LOCALE, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    ...(signed ? { signDisplay: 'exceptZero' } : {}),
  }).format(rounded)}%`;
}

/** `true` si el par tiene un importe en la divisa base. */
export const hasBase = (pair: MoneyPair | null | undefined): boolean =>
  typeof pair?.base === 'number';

/** Motivo, en lenguaje llano, de cada aviso de dato que falta. */
export function warningMessage(warning: PortfolioWarning): string {
  const date = warning.date ? ` del ${formatIsoDate(warning.date)}` : '';
  switch (warning.code) {
    case 'missing_price':
      return `Sin cotización de ${warning.symbol}: no se puede calcular su valor ni sus ganancias.`;
    case 'missing_fx_rate':
      return `Falta el tipo de cambio ${warning.symbol}${date}: lo que depende de él aparece como «${NO_DATA}».`;
    case 'missing_history':
      return `Faltan precios diarios de ${warning.symbol}${date}: el gráfico puede tener huecos.`;
  }
}

/** Texto corto de cada tipo de aviso (para títulos y listas). */
export const WARNING_TITLES: Readonly<Record<PortfolioWarningCode, string>> = {
  missing_price: 'Sin cotización',
  missing_fx_rate: 'Sin tipo de cambio',
  missing_history: 'Sin historial',
};

/** Orden de los grupos en el aviso (de lo más grave a lo menos). */
const WARNING_ORDER: readonly PortfolioWarningCode[] = [
  'missing_price',
  'missing_fx_rate',
  'missing_history',
];

/** Un tipo de aviso con todo lo que le falta, listo para escribirse una sola vez. */
export interface WarningGroup {
  code: PortfolioWarningCode;
  /** Encabezado del grupo (`Sin cotización`). */
  title: string;
  /** Qué falta, uno por símbolo o par: `AAPL`, `EUR/USD del 5 dic 2026`. */
  items: string[];
  /** Lo que implica, en singular o plural según haya uno o varios (`No se puede calcular…`). */
  consequence: string;
}

/** Cuántas fechas de un mismo símbolo se escriben una por una; con más se da el rango. */
const MAX_LISTED_DATES = 2;

function describeItem(symbol: string, dates: readonly string[]): string {
  if (dates.length === 0) return symbol;
  const [first = '', second = ''] = dates;
  if (dates.length === 1) return `${symbol} del ${formatIsoDate(first)}`;
  if (dates.length <= MAX_LISTED_DATES) {
    return `${symbol} del ${formatIsoDate(first)} y del ${formatIsoDate(second)}`;
  }
  const last = dates[dates.length - 1] ?? first;
  return `${symbol} (${dates.length} fechas, del ${formatIsoDate(first)} al ${formatIsoDate(last)})`;
}

function consequenceOf(code: PortfolioWarningCode, plural: boolean): string {
  switch (code) {
    case 'missing_price':
      return plural
        ? 'No se pueden calcular sus valores ni sus ganancias.'
        : 'No se puede calcular su valor ni sus ganancias.';
    case 'missing_fx_rate':
      return `Lo que depende ${plural ? 'de ellos' : 'de él'} aparece como «${NO_DATA}».`;
    case 'missing_history':
      return 'El gráfico puede tener huecos.';
  }
}

/**
 * Agrupa los avisos por tipo: UNA entrada por tipo con todos sus símbolos (o pares), en vez de una
 * por símbolo. Un símbolo repetido se junta con sus fechas (las del par de divisas, por ejemplo) y
 * no se pierde ni el par ni la fecha que cada aviso traía.
 */
export function groupWarnings(warnings: readonly PortfolioWarning[]): WarningGroup[] {
  const groups: WarningGroup[] = [];
  for (const code of WARNING_ORDER) {
    const dates = new Map<string, Set<string>>();
    for (const warning of warnings) {
      if (warning.code !== code) continue;
      const known = dates.get(warning.symbol) ?? new Set<string>();
      if (warning.date) known.add(warning.date);
      dates.set(warning.symbol, known);
    }
    if (dates.size === 0) continue;
    const items = [...dates].map(([symbol, set]) => describeItem(symbol, [...set].sort()));
    groups.push({
      code,
      title: WARNING_TITLES[code],
      items,
      consequence: consequenceOf(code, items.length > 1),
    });
  }
  return groups;
}

/** Une los nombres con "y" ("AAPL, CSPX.L y SXR8.DE"), devolviendo las partes para pintarlas. */
export function listParts(items: readonly string[]): Array<{ text: string; item: boolean }> {
  const formatter = new Intl.ListFormat(LOCALE, { style: 'long', type: 'conjunction' });
  return formatter
    .formatToParts([...items])
    .map((part) => ({ text: part.value, item: part.type === 'element' }));
}

const dateFormat = new Intl.DateTimeFormat(LOCALE, {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** `2026-12-07` → `7 dic 2026`. Una fecha rara se devuelve tal cual. */
export function formatIsoDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? iso : dateFormat.format(date);
}

/**
 * Por qué una cifra de una posición es "Sin dato": el primer aviso de la posición, o una frase
 * general si la API no dio el motivo.
 */
export function missingReason(warnings: readonly PortfolioWarning[]): string {
  const first = warnings[0];
  return first ? warningMessage(first) : 'Falta un dato (precio o tipo de cambio) para calcularlo.';
}
