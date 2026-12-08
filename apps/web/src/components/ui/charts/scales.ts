/** Ayudas matemáticas de los gráficos SVG (puras, sin React). */

/** Redondea `value` a un número "bonito" (1, 2, 5 por una potencia de 10). */
function niceNumber(value: number, round: boolean): number {
  const exponent = Math.floor(Math.log10(value));
  const fraction = value / 10 ** exponent;
  let nice: number;
  if (round) {
    nice = fraction < 1.5 ? 1 : fraction < 3 ? 2 : fraction < 7 ? 5 : 10;
  } else {
    nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  }
  return nice * 10 ** exponent;
}

export interface NiceScale {
  /** Valores de las marcas del eje, de menor a mayor. */
  ticks: number[];
  /** Límites del dominio, múltiplos del paso (incluyen todos los datos y el cero). */
  min: number;
  max: number;
  step: number;
}

/**
 * Marcas "bonitas" para un eje con valores entre `min` y `max`. El dominio siempre incluye el cero
 * (un gráfico de barras sin él engaña) y se amplía a múltiplos de un paso redondo (1, 2, 5 × 10ⁿ).
 * `target` es el número aproximado de marcas.
 */
export function niceScale(min: number, max: number, target = 5): NiceScale {
  let low = Math.min(min, 0);
  let high = Math.max(max, 0);
  if (low === high) {
    // Sin datos o todos cero: un dominio mínimo para poder dibujar.
    high = low + 1;
  }
  const step = niceNumber((high - low) / Math.max(1, target - 1), true);
  low = Math.floor(low / step) * step;
  high = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  // El `+ step / 2` evita perder la última marca por errores de coma flotante.
  for (let tick = low; tick <= high + step / 2; tick += step) {
    ticks.push(Math.abs(tick) < step / 1e6 ? 0 : Number(tick.toPrecision(12)));
  }
  return { ticks, min: low, max: high, step };
}

/** Escala lineal de un dominio a un rango (el rango puede ir al revés, como en el eje Y del SVG). */
export function linearScale(
  domain: readonly [number, number],
  range: readonly [number, number],
): (value: number) => number {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0;
  return (value) => (span === 0 ? r0 : r0 + ((value - d0) / span) * (r1 - r0));
}

/** Tramos consecutivos de valores con dato: un hueco (`null`) corta la línea en dos. */
export function definedRuns(
  values: ReadonlyArray<number | null>,
): Array<Array<{ index: number; value: number }>> {
  const runs: Array<Array<{ index: number; value: number }>> = [];
  let current: Array<{ index: number; value: number }> = [];
  values.forEach((value, index) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      current.push({ index, value });
    } else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  });
  if (current.length > 0) runs.push(current);
  return runs;
}

/**
 * Cada cuántas categorías se escribe su etiqueta para que no se pisen: `1` si caben todas.
 * `labelWidth` es el ancho estimado de la etiqueta más larga, en píxeles.
 */
export function labelStep(count: number, innerWidth: number, labelWidth: number): number {
  if (count <= 1 || innerWidth <= 0) return 1;
  const slot = innerWidth / count;
  return Math.max(1, Math.ceil((labelWidth + 6) / slot));
}

/** Índice de la categoría bajo una posición X del área de dibujo, o `null` si queda fuera. */
export function indexAtPosition(
  x: number,
  left: number,
  innerWidth: number,
  count: number,
): number | null {
  if (count <= 0 || innerWidth <= 0 || x < left || x > left + innerWidth) return null;
  return Math.min(count - 1, Math.floor(((x - left) / innerWidth) * count));
}

/** Suma de los valores con dato de una categoría, separando positivos y negativos (barras apiladas). */
export function stackExtent(values: ReadonlyArray<number | null>): {
  positive: number;
  negative: number;
} {
  let positive = 0;
  let negative = 0;
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (value >= 0) positive += value;
    else negative += value;
  }
  return { positive, negative };
}
