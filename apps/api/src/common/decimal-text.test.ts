import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  MONEY_SHAPE,
  QUANTITY_SHAPE,
  RATE_SHAPE,
  decimalToText,
  decimalToTextOrNull,
  describeShape,
  isDecimalText,
  isZeroDecimalText,
} from './decimal-text';

describe('isDecimalText', () => {
  it.each(['0', '1', '10', '150.25', '0.5', '0.00000001', '123456789012', '999999999999.99999999'])(
    'acepta "%s" como importe',
    (value) => {
      expect(isDecimalText(value, MONEY_SHAPE)).toBe(true);
    },
  );

  it.each([
    ['con signo', '-1'],
    ['con más', '+1'],
    ['notación científica', '1e5'],
    ['notación científica con decimales', '1.5E-3'],
    ['con espacios', ' 1'],
    ['con espacios al final', '1 '],
    ['vacío', ''],
    ['sin parte entera', '.5'],
    ['sin parte decimal', '5.'],
    ['ceros a la izquierda', '01'],
    ['varios ceros a la izquierda', '00.5'],
    ['con coma', '1,5'],
    ['con separador de miles', '1_000'],
    ['dos puntos', '1.2.3'],
    ['letras', 'abc'],
    ['hexadecimal', '0x10'],
    ['infinito', 'Infinity'],
    ['NaN', 'NaN'],
    ['dígitos de otro alfabeto', '١٢٣'],
  ])('rechaza un texto %s', (_name, value) => {
    expect(isDecimalText(value, MONEY_SHAPE)).toBe(false);
  });

  it('rechaza lo que no es un texto', () => {
    for (const value of [1, 1.5, null, undefined, {}, [], true]) {
      expect(isDecimalText(value, MONEY_SHAPE)).toBe(false);
    }
  });

  it('respeta los límites de cada columna: enteros y decimales', () => {
    // Importes: Decimal(20, 8) = 12 enteros + 8 decimales.
    expect(isDecimalText('1'.repeat(12), MONEY_SHAPE)).toBe(true);
    expect(isDecimalText('1'.repeat(13), MONEY_SHAPE)).toBe(false);
    expect(isDecimalText('1.12345678', MONEY_SHAPE)).toBe(true);
    expect(isDecimalText('1.123456789', MONEY_SHAPE)).toBe(false);
    // Cantidades: Decimal(24, 10) = 14 enteros + 10 decimales.
    expect(isDecimalText('1'.repeat(14), QUANTITY_SHAPE)).toBe(true);
    expect(isDecimalText('1'.repeat(15), QUANTITY_SHAPE)).toBe(false);
    expect(isDecimalText('0.0000000001', QUANTITY_SHAPE)).toBe(true);
    expect(isDecimalText('0.00000000001', QUANTITY_SHAPE)).toBe(false);
    // Tipos de cambio: Decimal(20, 10) = 10 enteros + 10 decimales.
    expect(isDecimalText('1'.repeat(10), RATE_SHAPE)).toBe(true);
    expect(isDecimalText('1'.repeat(11), RATE_SHAPE)).toBe(false);
    expect(isDecimalText('1.0000000001', RATE_SHAPE)).toBe(true);
    expect(isDecimalText('1.00000000001', RATE_SHAPE)).toBe(false);
  });

  it('los valores máximos de cada columna caben de verdad en ella (sin desbordar)', () => {
    const max = (shape: { integerDigits: number; fractionDigits: number }) =>
      `${'9'.repeat(shape.integerDigits)}.${'9'.repeat(shape.fractionDigits)}`;
    for (const [shape, precision] of [
      [MONEY_SHAPE, 20],
      [QUANTITY_SHAPE, 24],
      [RATE_SHAPE, 20],
    ] as const) {
      const digits = max(shape).replace('.', '');
      expect(digits.length).toBe(precision);
      expect(isDecimalText(max(shape), shape)).toBe(true);
    }
  });
});

describe('isZeroDecimalText', () => {
  it.each(['0', '0.0', '0.00000000'])('"%s" es cero', (value) => {
    expect(isZeroDecimalText(value)).toBe(true);
  });

  it.each(['0.1', '1', '10', '0.00000001', '00'])('"%s" no es cero', (value) => {
    expect(isZeroDecimalText(value)).toBe(false);
  });
});

describe('describeShape', () => {
  it('describe los límites en español', () => {
    expect(describeShape(MONEY_SHAPE)).toBe('hasta 12 enteros y 8 decimales');
    expect(describeShape(QUANTITY_SHAPE)).toBe('hasta 14 enteros y 10 decimales');
  });
});

describe('decimalToText', () => {
  it('nunca usa notación científica ni ceros de relleno', () => {
    expect(decimalToText(new Prisma.Decimal('0.00000001'))).toBe('0.00000001');
    expect(decimalToText(new Prisma.Decimal('1e-8'))).toBe('0.00000001');
    expect(decimalToText(new Prisma.Decimal('150.2500'))).toBe('150.25');
    expect(decimalToText(new Prisma.Decimal('200.00000000'))).toBe('200');
    expect(decimalToText(new Prisma.Decimal('1e21'))).toBe('1000000000000000000000');
    expect(decimalToText(new Prisma.Decimal(0))).toBe('0');
    expect(decimalToText(new Prisma.Decimal('-3.50'))).toBe('-3.5');
  });

  it('decimalToTextOrNull: null se queda en null', () => {
    expect(decimalToTextOrNull(null)).toBeNull();
    expect(decimalToTextOrNull(new Prisma.Decimal('2.50'))).toBe('2.5');
  });
});
