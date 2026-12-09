import type { ScreenerRow } from '@invertir/shared';
import {
  LOCALE,
  NO_VALUE,
  formatNumber,
  formatPercent,
  formatPrice,
  formatTime,
  formatVolume,
  toDate,
  type DateInput,
} from '@/lib/format';
import { isSessionOnlyTime } from '@/lib/quote-time';

/** RSI por debajo del cual un valor está «sobrevendido». */
export const RSI_OVERSOLD = 30;

/** RSI por encima del cual un valor está «sobrecomprado». */
export const RSI_OVERBOUGHT = 70;

/**
 * `true` si el valor solo tiene datos diarios («Cierre diario»): lo dice la API en `dailyOnly` (los
 * ETF UCITS de Londres y Xetra), con el mismo criterio que la ficha. No se deduce de la bolsa ni del tipo.
 */
export function isDailyOnly(row: Pick<ScreenerRow, 'dailyOnly'>): boolean {
  return row.dailyOnly;
}

/** Precio con su divisa (`USD 150.25`, `61,531.50 GBX`). */
export function priceText(row: ScreenerRow): string {
  return formatPrice(row.price, row.currency, { symbol: row.symbol, type: row.type });
}

/** Capitalización (en USD) en formato compacto: `USD 2.5 B`; el importe exacto va en {@link capTitle}. */
export function capText(value: number | null): string {
  return value === null ? NO_VALUE : `USD ${formatVolume(value)}`;
}

/** Importe exacto de la capitalización, para el `title` de la celda (`USD 2,500,000,000,000`). */
export function capTitle(value: number | null): string | undefined {
  return value === null ? undefined : `USD ${formatNumber(value, { decimals: 0 })}`;
}

/** P/E o RSI con un decimal. */
export function ratioText(value: number | null): string {
  return formatNumber(value, { decimals: 1 });
}

/** Rendimiento por dividendo, sin signo (`0.55%`). */
export function yieldText(value: number | null): string {
  return formatPercent(value, { signed: false });
}

/**
 * Distancia del precio a una media, en porcentaje (`3.4`: un 3,4 % por encima), o `null` si falta el
 * precio o la media. Precio y media van en la misma moneda.
 */
export function distanceToAverage(price: number | null, average: number | null): number | null {
  if (price === null || average === null || average === 0) return null;
  return (price / average - 1) * 100;
}

/** Cómo se lee el RSI: sobrevendido, sobrecomprado o normal; `null` sin dato. */
export function rsiZone(rsi: number | null): 'oversold' | 'overbought' | 'normal' | null {
  if (rsi === null) return null;
  if (rsi < RSI_OVERSOLD) return 'oversold';
  if (rsi > RSI_OVERBOUGHT) return 'overbought';
  return 'normal';
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** `9 dic`: día y mes en la zona indicada. */
function dayMonth(date: Date, timeZone: string): string {
  let format = dayFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat(LOCALE, { timeZone, day: 'numeric', month: 'short' });
    dayFormats.set(timeZone, format);
  }
  return format.format(date);
}

/**
 * El día (`9 dic`) de la hora de una cotización. Los datos que solo tienen sesión (las 00:00 UTC, los
 * ETF irlandeses) llevan el día de la sesión, en UTC; los demás, el día en la zona `timeZone`.
 */
export function quoteDayText(iso: DateInput, timeZone: string): string {
  const date = toDate(iso);
  if (!date) return NO_VALUE;
  return dayMonth(date, isSessionOnlyTime(iso) ? 'UTC' : timeZone);
}

/**
 * «Precios de las 15:59 del 9 dic» con la hora de la zona `timeZone` (la del navegador, o UTC en el
 * servidor). Si la hora es solo una sesión (medianoche UTC), «Precios del 9 dic».
 */
export function pricesAsOfText(iso: DateInput, timeZone: string): string {
  const date = toDate(iso);
  if (!date) return NO_VALUE;
  if (isSessionOnlyTime(iso)) return `Precios del ${dayMonth(date, 'UTC')}`;
  return `Precios de las ${formatTime(iso, { timeZone })} del ${dayMonth(date, timeZone)}`;
}

/** `title` de una fila con el precio de una sesión anterior (`Precio del 8 dic`). */
export function stalePriceTitle(iso: DateInput | null, timeZone: string): string {
  return iso === null
    ? 'Precio de una sesión anterior'
    : `Precio del ${quoteDayText(iso, timeZone)}`;
}
