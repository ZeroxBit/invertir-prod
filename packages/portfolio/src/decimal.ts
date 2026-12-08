import Decimal from 'decimal.js';

/**
 * Constructor de `Decimal` propio del paquete: precisión de 40 cifras significativas. Es un clon, así
 * que la configuración global de `decimal.js` (que puede estar usando otro módulo) no se toca.
 */
export const D = Decimal.clone({ precision: 40 });

/** Un número decimal exacto de este paquete. */
export type Dec = InstanceType<typeof D>;

/** Cero. */
export const ZERO: Dec = new D(0);

/** Uno. */
export const ONE: Dec = new D(1);

/**
 * Lee un texto decimal (`"10.5"`, `"1e-7"`) como `Decimal`.
 *
 * @param text Texto a leer.
 * @param what Qué se está leyendo, para el mensaje de error (por ejemplo, `la cantidad de la operación 7`).
 * @throws {RangeError} Si el texto no es un número finito.
 */
export function parseDecimal(text: string, what: string): Dec {
  let value: Dec;
  try {
    value = new D(text.trim());
  } catch {
    throw new RangeError(`${what} no es un número válido: "${text}"`);
  }
  if (!value.isFinite()) {
    throw new RangeError(`${what} no es un número finito: "${text}"`);
  }
  return value;
}

/** Suma que propaga el "sin dato": si falta algún sumando, falta el resultado. */
export function addNullable(a: Dec | null, b: Dec | null): Dec | null {
  return a === null || b === null ? null : a.plus(b);
}

/** Resta que propaga el "sin dato". */
export function subNullable(a: Dec | null, b: Dec | null): Dec | null {
  return a === null || b === null ? null : a.minus(b);
}

/** Suma una lista de importes; es `null` si falta alguno. La lista vacía suma 0. */
export function sumNullable(values: readonly (Dec | null)[]): Dec | null {
  let total: Dec = ZERO;
  for (const value of values) {
    if (value === null) return null;
    total = total.plus(value);
  }
  return total;
}

/** Cociente que es `null` si falta un dato o el divisor es cero. */
export function divideNullable(numerator: Dec | null, denominator: Dec | null): Dec | null {
  if (numerator === null || denominator === null || denominator.isZero()) return null;
  return numerator.div(denominator);
}

/** Pasa a `number` para devolver el resultado. Evita el `-0`, que `toEqual` distingue del `0`. */
export function toNumber(value: Dec): number {
  return value.isZero() ? 0 : value.toNumber();
}

/** Igual que {@link toNumber}, conservando el `null`. */
export function toNumberOrNull(value: Dec | null): number | null {
  return value === null ? null : toNumber(value);
}

/** Decimales con los que se escriben las cantidades (los de la columna `quantity` de la BD). */
const QUANTITY_DECIMALS = 10;

/**
 * Una cantidad como texto decimal, sin exponente ni ceros de más, redondeada a 10 decimales (los de
 * la BD): un split de 3 a 2 deja periodos infinitos que no conviene enseñar.
 */
export function quantityText(quantity: Dec): string {
  return quantity.toDecimalPlaces(QUANTITY_DECIMALS, Decimal.ROUND_HALF_UP).toFixed();
}
