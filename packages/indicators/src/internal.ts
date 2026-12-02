import type { NumberArray, Series } from './types';

/**
 * Utilidades internas: validación de parámetros, tratamiento de entradas no válidas y
 * ventanas móviles. No forman parte de la API pública del paquete.
 */

/**
 * Por debajo de esta fracción del nivel de precios, una dispersión se considera cero.
 * Es mucho mayor que el error de redondeo de las sumas y mucho menor que cualquier tick real.
 */
export const NEGLIGIBLE = 1e-10;

/** Serie de `n` nulos. */
export function nullSeries(n: number): Series {
  return new Array<number | null>(n).fill(null);
}

/** Exige que `value` sea un entero >= 1. */
export function assertPeriod(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} debe ser un entero >= 1 (recibido: ${String(value)})`);
  }
}

/** Exige que `value` sea un número finito >= `min`. */
export function assertFiniteAtLeast(name: string, value: number, min: number): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    throw new RangeError(
      `${name} debe ser un número finito >= ${min} (recibido: ${String(value)})`,
    );
  }
}

/** Exige que todos los arrays tengan la misma longitud. */
export function assertSameLength(
  fn: string,
  arrays: Record<string, { readonly length: number }>,
): void {
  const entries = Object.entries(arrays);
  const first = entries[0];
  if (!first) return;
  for (const [name, array] of entries) {
    if (array.length !== first[1].length) {
      throw new RangeError(
        `${fn}: los arrays deben tener la misma longitud (${first[0]}: ${first[1].length}, ` +
          `${name}: ${array.length})`,
      );
    }
  }
}

/** Un valor de entrada válido es un número finito (ni `NaN` ni `±Infinity`). */
function isValid(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Los tramos de entrada que reciben los cálculos: un array por cada entrada del indicador. */
export type Segment<T extends readonly NumberArray[]> = { [K in keyof T]: NumberArray };

/**
 * Ejecuta `compute` sobre tramos de entrada válidos y devuelve resultados alineados con la
 * entrada original.
 *
 * Una posición es inválida si CUALQUIERA de las entradas no es un número finito. Esas posiciones
 * dan `null` en todas las salidas y cortan la serie en tramos independientes: el indicador se
 * recalcula (con su periodo de arranque) en cada tramo, de modo que un hueco nunca contamina los
 * valores posteriores. Si no hay posiciones inválidas, `compute` recibe la entrada tal cual.
 */
export function runSegments<const T extends readonly NumberArray[], K extends string>(
  inputs: T,
  keys: readonly K[],
  compute: (segment: Segment<T>) => Record<K, Series>,
): Record<K, Series> {
  const n = inputs[0]?.length ?? 0;
  const validAt = (i: number): boolean => inputs.every((input) => isValid(input[i]));

  let allValid = true;
  for (let i = 0; i < n && allValid; i++) allValid = validAt(i);
  if (allValid) return compute(inputs as unknown as Segment<T>);

  const out = {} as Record<K, Series>;
  for (const key of keys) out[key] = nullSeries(n);

  let i = 0;
  while (i < n) {
    while (i < n && !validAt(i)) i++;
    const start = i;
    while (i < n && validAt(i)) i++;
    if (i === start) continue;
    const result = compute(inputs.map((input) => input.slice(start, i)) as unknown as Segment<T>);
    for (const key of keys) {
      const source = result[key];
      const target = out[key];
      for (let j = 0; j < source.length; j++) target[start + j] = source[j] ?? null;
    }
  }
  return out;
}

/** Variante de {@link runSegments} para indicadores con una sola salida. */
export function runSegments1<const T extends readonly NumberArray[]>(
  inputs: T,
  compute: (segment: Segment<T>) => Series,
): Series {
  return runSegments(inputs, ['value'] as const, (segment) => ({ value: compute(segment) })).value;
}

/** Índice del primer valor no nulo, o -1 si no hay ninguno. */
export function firstValid(series: Series): number {
  for (let i = 0; i < series.length; i++) if (series[i] !== null) return i;
  return -1;
}

/** Coloca `inner` en una serie de longitud `n`, desplazada `offset` posiciones. */
export function embed(n: number, offset: number, inner: Series): Series {
  const out = nullSeries(n);
  for (let j = 0; j < inner.length && offset + j < n; j++) out[offset + j] = inner[j] ?? null;
  return out;
}

/**
 * Aplica `compute` a la parte con datos de una serie (los nulos de arranque se recortan) y
 * devuelve el resultado alineado con la serie original. Se usa para encadenar indicadores.
 */
export function onValid(series: Series, compute: (dense: number[]) => Series): Series {
  const first = firstValid(series);
  if (first < 0) return nullSeries(series.length);
  return embed(series.length, first, compute(series.slice(first) as number[]));
}

/** Máximo móvil en O(n) (cola monótona). `null` hasta completar la primera ventana. */
export function rollingMax(values: NumberArray, period: number): Series {
  return rollingExtreme(values, period, true);
}

/** Mínimo móvil en O(n) (cola monótona). `null` hasta completar la primera ventana. */
export function rollingMin(values: NumberArray, period: number): Series {
  return rollingExtreme(values, period, false);
}

function rollingExtreme(values: NumberArray, period: number, max: boolean): Series {
  const n = values.length;
  const out = nullSeries(n);
  // Cola de índices con valores monótonos: el primero es el extremo de la ventana actual.
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) {
    const value = values[i]!;
    while (tail > head) {
      const back = values[queue[tail - 1]!]!;
      if (max ? back <= value : back >= value) tail--;
      else break;
    }
    queue[tail++] = i;
    if (queue[head]! <= i - period) head++;
    if (i >= period - 1) out[i] = values[queue[head]!]!;
  }
  return out;
}
