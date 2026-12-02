import { slugToSymbol, symbolToSlug, type Candle } from '@invertir/shared';

/** Parámetro de la URL con los símbolos comparados: `?comparar=MSFT,SPY`. */
export const COMPARE_PARAM = 'comparar';

/** Máximo de símbolos que se comparan con el principal. */
export const MAX_COMPARE = 3;

/**
 * Posiciones de la paleta de series de los símbolos comparados (el principal usa el color de
 * acento). Son las más distintas entre sí.
 */
export const COMPARE_SLOTS: readonly number[] = [0, 1, 2];

/**
 * Símbolos de `?comparar=`: separados por comas, con `_` en lugar de `/` (`EUR_USD`; también se
 * acepta `EUR/USD`). Se ignoran, sin romper nada, los inválidos, los repetidos, el propio símbolo
 * principal y todo lo que pase de {@link MAX_COMPARE}.
 */
export function parseCompare(value: string | null | undefined, main: string): string[] {
  const result: string[] = [];
  for (const part of (value ?? '').split(',')) {
    const symbol = part.trim() === '' ? null : slugToSymbol(part.trim());
    if (!symbol || symbol === main.toUpperCase() || result.includes(symbol)) continue;
    if (result.length < MAX_COMPARE) result.push(symbol);
  }
  return result;
}

/** Valor de `?comparar=` para unos símbolos (`['EUR/USD', 'SPY']` → `EUR_USD,SPY`). */
export function serializeCompare(symbols: readonly string[]): string {
  return symbols.map(symbolToSlug).join(',');
}

/**
 * Ruta con el parámetro `comparar` puesto (o quitado si no hay símbolos), conservando el resto de
 * la consulta. La coma va tal cual (no como `%2C`) para que la dirección sea legible.
 */
export function compareHref(pathname: string, search: string, symbols: readonly string[]): string {
  const params = new URLSearchParams(search);
  params.delete(COMPARE_PARAM);
  const parts = [
    params.toString(),
    symbols.length > 0 ? `${COMPARE_PARAM}=${serializeCompare(symbols)}` : '',
  ]
    .filter(Boolean)
    .join('&');
  return parts ? `${pathname}?${parts}` : pathname;
}

/** Cambio porcentual de un cierre respecto a la base, o `null` si no hay base válida. */
export function percentFromBase(close: number, base: number | null | undefined): number | null {
  if (typeof base !== 'number' || !Number.isFinite(base) || base === 0) return null;
  return Number.isFinite(close) ? (close / base - 1) * 100 : null;
}

/**
 * Cierre base de una serie comparada: el de su primera vela visible (las anteriores son
 * calentamiento y quedan con un porcentaje negativo o positivo respecto a ella).
 */
export function baseClose(candles: readonly Candle[], visibleStart: number): number | null {
  if (candles.length === 0) return null;
  return candles[Math.min(Math.max(0, visibleStart), candles.length - 1)]?.close ?? null;
}

/**
 * Porcentaje de una serie en un instante: el de la última vela con `time` igual o anterior al de
 * `at` (o la última si `at` es `null`). Antes de la primera vela no hay valor. `times` va en
 * orden ascendente.
 */
export function percentAt(
  times: readonly number[],
  percents: readonly (number | null)[],
  at: number | null,
): number | null {
  if (times.length === 0) return null;
  if (at === null) return percents[percents.length - 1] ?? null;
  let low = 0;
  let high = times.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if ((times[mid] as number) <= at) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found === -1 ? null : (percents[found] ?? null);
}

/**
 * Por qué no se puede añadir `candidate` a la comparación, o `null` si se puede: ya es el símbolo
 * principal, ya se compara o se llegó al máximo.
 */
export function compareBlockedReason(
  symbols: readonly string[],
  main: string,
  candidate: string,
): string | null {
  const symbol = candidate.toUpperCase();
  if (symbol === main.toUpperCase()) return `${symbol} es el símbolo principal del gráfico`;
  if (symbols.includes(symbol)) return `Ya comparas ${symbol}`;
  if (symbols.length >= MAX_COMPARE) {
    return `Máximo ${MAX_COMPARE} símbolos: quita alguno para añadir otro`;
  }
  return null;
}
