/**
 * Posición de un valor dentro de un rango, de 0 a 100 (el extremo inferior es 0). Se limita a los
 * extremos si el valor queda fuera (un precio por encima del máximo de 52 semanas, que se calcula
 * con las velas cerradas). Un rango sin amplitud (máximo = mínimo) deja el valor en el centro.
 * Devuelve `null` si algún dato no es un número.
 */
export function rangePosition(value: number, low: number, high: number): number | null {
  if (![value, low, high].every(Number.isFinite)) return null;
  if (high <= low) return 50;
  return Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100));
}

/** ¿Hay una cifra que mostrar? Un volumen `null`, `undefined`, 0 o no numérico se oculta. */
export function hasPositive(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}
