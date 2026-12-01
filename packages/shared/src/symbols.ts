/** Número máximo de símbolos que se pueden pedir en una sola petición (REST o WebSocket). */
export const MAX_SYMBOLS_PER_REQUEST = 50;

/** Formato de un símbolo normalizado: 1 a 20 caracteres, empezando por letra o dígito. */
const SYMBOL_PATTERN = /^[A-Z0-9][A-Z0-9./-]{0,19}$/;

/**
 * Normaliza un símbolo escrito por el usuario: quita todos los espacios y lo pasa a mayúsculas.
 *
 * @example
 * normalizeSymbol(' aapl '); // 'AAPL'
 * normalizeSymbol('eur/usd'); // 'EUR/USD'
 * normalizeSymbol('brk.b'); // 'BRK.B'
 */
export function normalizeSymbol(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase();
}

/**
 * Comprueba si un valor es un símbolo válido y ya normalizado (ver {@link normalizeSymbol}).
 *
 * Acepta de 1 a 20 caracteres en `A-Z`, `0-9`, `.`, `/` y `-`, empezando por letra o dígito
 * (`AAPL`, `BRK.B`, `BF-B`, `EUR/USD`, `BTC/USD`). Rechaza además cualquier secuencia `..`
 * para que un símbolo nunca pueda formar una ruta relativa (`../`).
 */
export function isValidSymbol(value: unknown): value is string {
  return typeof value === 'string' && SYMBOL_PATTERN.test(value) && !value.includes('..');
}
