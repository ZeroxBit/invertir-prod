/**
 * Tolerancia relativa con la que dos números se consideran iguales. Las medias y los osciladores
 * acumulan errores de coma flotante (la SMA de una serie constante puede salir una millonésima de
 * céntimo por encima o por debajo del precio): sin tolerancia, una serie plana daría señales de
 * compra o venta por puro ruido numérico.
 */
export const EQUALITY_TOLERANCE = 1e-9;

/**
 * Compara `a` con `b` con tolerancia: `1` si `a` es mayor, `-1` si es menor y `0` si son iguales.
 *
 * @param scale Magnitud con la que se mide la tolerancia (por defecto, la mayor de `a`, `b` y 1).
 * Para valores que se compran con el precio (MACD, Bull/Bear Power) conviene pasar el precio.
 */
export function compare(
  a: number,
  b: number,
  scale: number = Math.max(1, Math.abs(a), Math.abs(b)),
): -1 | 0 | 1 {
  const difference = a - b;
  if (Math.abs(difference) <= EQUALITY_TOLERANCE * scale) return 0;
  return difference > 0 ? 1 : -1;
}

/** Redondea a `decimals` decimales (los valores `null` se quedan como están). */
export function roundTo(value: number, decimals: number): number;
export function roundTo(value: number | null, decimals: number): number | null;
export function roundTo(value: number | null, decimals: number): number | null {
  if (value === null) return null;
  const factor = 10 ** decimals;
  // `+ Number.EPSILON` evita que 1.005 se redondee hacia abajo por su representación binaria.
  const rounded = Math.round((value + Number.EPSILON * Math.sign(value)) * factor) / factor;
  // Un valor negativo diminuto redondea a -0: se devuelve 0 (el JSON ya lo escribiría como 0).
  return rounded === 0 ? 0 : rounded;
}

/** Decimales de los valores en la escala del precio (medias, MACD, ATR, pivotes...). */
export const PRICE_DECIMALS = 6;

/** Decimales de los osciladores acotados (RSI, estocástico, ADX, %R, CCI, ROC...). */
export const OSCILLATOR_DECIMALS = 4;

/** Decimales de la puntuación del resumen. */
export const SCORE_DECIMALS = 4;
