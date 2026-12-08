import { Prisma } from '@prisma/client';

/**
 * Forma de una columna `Decimal(precisión, escala)` de la BD: cuántas cifras caben a cada lado del
 * punto decimal.
 */
export interface DecimalShape {
  /** Cifras enteras (precisión - escala). */
  integerDigits: number;
  /** Cifras decimales (la escala). */
  fractionDigits: number;
}

/** `Decimal(24, 10)`: cantidades de acciones, ETF o monedas. */
export const QUANTITY_SHAPE: DecimalShape = { integerDigits: 14, fractionDigits: 10 };

/** `Decimal(20, 8)`: precios, importes, comisiones y umbrales de las alertas. */
export const MONEY_SHAPE: DecimalShape = { integerDigits: 12, fractionDigits: 8 };

/** `Decimal(20, 10)`: tipos de cambio. */
export const RATE_SHAPE: DecimalShape = { integerDigits: 10, fractionDigits: 10 };

/** Patrones ya compilados por forma (se crean una vez). */
const patterns = new Map<DecimalShape, RegExp>();

/**
 * Patrón de un texto decimal sin signo para una columna: enteros sin ceros a la izquierda (salvo el
 * propio `0`), con parte decimal opcional de 1 a `fractionDigits` cifras. Sin notación científica,
 * signos ni espacios, y sin `.5` ni `5.`.
 */
function patternOf(shape: DecimalShape): RegExp {
  let pattern = patterns.get(shape);
  if (pattern === undefined) {
    pattern = new RegExp(
      `^(0|[1-9]\\d{0,${shape.integerDigits - 1}})(\\.\\d{1,${shape.fractionDigits}})?$`,
    );
    patterns.set(shape, pattern);
  }
  return pattern;
}

/** `true` si es un texto decimal sin signo que cabe en la columna (ver {@link patternOf}). */
export function isDecimalText(value: unknown, shape: DecimalShape): value is string {
  return typeof value === 'string' && patternOf(shape).test(value);
}

/** `true` si un texto decimal (ya validado) vale cero: `0`, `0.0`, `0.000`. */
export function isZeroDecimalText(text: string): boolean {
  return /^0(\.0+)?$/.test(text);
}

/**
 * Descripción en español de lo que admite una columna, para los mensajes de error:
 * `hasta 14 enteros y 10 decimales`.
 */
export function describeShape(shape: DecimalShape): string {
  return `hasta ${shape.integerDigits} enteros y ${shape.fractionDigits} decimales`;
}

/**
 * Texto de un `Decimal` de la BD: sin ceros de relleno y NUNCA en notación científica
 * (`0.00000001`, no `1e-8`).
 */
export function decimalToText(value: Prisma.Decimal): string {
  return value.toFixed();
}

/** Como {@link decimalToText}, y `null` si no hay valor. */
export function decimalToTextOrNull(value: Prisma.Decimal | null): string | null {
  return value === null ? null : decimalToText(value);
}
