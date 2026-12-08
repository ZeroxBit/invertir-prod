import { describe, expect, it } from 'vitest';
import {
  decAdd,
  decFormat,
  decFromCanonical,
  decMul,
  decRound,
  decSub,
  formatDecimalText,
  isZeroDecimal,
  parseDecimalInput,
  parsePositiveInteger,
  trimDecimalText,
  type DecimalLimits,
} from './decimal';

const LIMITS: DecimalLimits = { maxIntegerDigits: 12, maxDecimals: 8 };

/** Texto canónico de lo que se escribe, o el código del error. */
function read(raw: string, limits: DecimalLimits = LIMITS): string {
  const result = parseDecimalInput(raw, limits);
  return result.ok ? result.value : `error:${result.code}`;
}

describe('parseDecimalInput: lo que se acepta', () => {
  it.each([
    ['10', '10'],
    ['10.5', '10.5'],
    ['10,5', '10.5'],
    ['0.5', '0.5'],
    ['.5', '0.5'],
    [',5', '0.5'],
    ['  42  ', '42'],
    ['007', '7'],
    ['0', '0'],
    ['0.0', '0'],
    ['12,5', '12.5'],
    ['0,25', '0.25'],
  ])('%j se lee como %j', (raw, expected) => {
    expect(read(raw)).toBe(expected);
  });

  it('quita los ceros de más de la parte decimal', () => {
    expect(read('10.50')).toBe('10.5');
    expect(read('10.000')).toBe('10');
    expect(read('0.10')).toBe('0.1');
  });

  it('acepta separadores de miles bien puestos con el último separador como decimal', () => {
    expect(read('1,234.5')).toBe('1234.5');
    expect(read('1.234,5')).toBe('1234.5');
    expect(read('12,345.67')).toBe('12345.67');
    expect(read('1,234,567.89')).toBe('1234567.89');
    expect(read('1.234.567,89')).toBe('1234567.89');
  });

  it('acepta millares cuando no hay duda (varios separadores o los dos tipos)', () => {
    expect(read('12,345.5')).toBe('12345.5');
    expect(read('1,234.56')).toBe('1234.56');
    expect(read('1.234,56')).toBe('1234.56');
  });

  it('acepta un entero con separadores de miles repetidos', () => {
    expect(read('1,234,567')).toBe('1234567');
    expect(read('1.234.567')).toBe('1234567');
  });

  it('el punto con tres decimales es siempre un decimal (como en el resto de la web)', () => {
    expect(read('1.234')).toBe('1.234');
    expect(read('0,123')).toBe('0.123');
  });

  it('una coma con tres cifras detrás de un cero inicial no es ambigua: es decimal', () => {
    expect(read('0,123')).toBe('0.123');
  });

  it('no pasa por number: conserva todas las cifras', () => {
    expect(read('12345678901.12345678')).toBe('12345678901.12345678');
    expect(read('0.1')).toBe('0.1');
    expect(read('0.30000000000000004')).toBe('error:too-many-decimals');
  });
});

describe('parseDecimalInput: lo ambiguo no se adivina', () => {
  it.each(['1,234', '12,345', '999,999', '5,000'])('%j se rechaza como ambiguo', (raw) => {
    expect(read(raw)).toBe('error:ambiguous');
  });

  it('el mensaje explica las dos lecturas y cómo escribirlo', () => {
    const result = parseDecimalInput('1,234', LIMITS);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('ambiguo');
    expect(result.message).toContain('1234');
    expect(result.message).toContain('1.234');
  });

  it('una coma con 1, 2 o 4 cifras detrás se lee como decimal sin dudar', () => {
    expect(read('1,2')).toBe('1.2');
    expect(read('1,23')).toBe('1.23');
    expect(read('1,2345')).toBe('1.2345');
  });
});

describe('parseDecimalInput: lo que se rechaza', () => {
  it('vacío', () => {
    expect(read('')).toBe('error:empty');
    expect(read('   ')).toBe('error:empty');
  });

  it('negativos', () => {
    expect(read('-5')).toBe('error:negative');
    expect(read('-0.5')).toBe('error:negative');
  });

  it.each(['abc', '1e5', '1 000', '1 234', '10 USD', '+5', '+3', '$5', '1_000', '0x10'])(
    '%j no es un número',
    (raw) => {
      expect(read(raw)).toBe('error:invalid');
    },
  );

  it.each(['.', ',', '..', ',,', '.,'])('%j no tiene ninguna cifra', (raw) => {
    expect(read(raw)).toBe('error:invalid');
  });

  it('un separador sin cifras detrás', () => {
    expect(read('10.')).toBe('error:invalid');
    expect(read('10,')).toBe('error:invalid');
    expect(read('1,234.')).toBe('error:invalid');
  });

  it('separadores repetidos que no son de miles', () => {
    expect(read('1..2')).toBe('error:invalid');
    expect(read('1,2,3')).toBe('error:invalid');
    expect(read('1.2.3')).toBe('error:invalid');
  });

  it('separadores de miles mal agrupados', () => {
    expect(read('1,23,456')).toBe('error:invalid');
    expect(read('1.23.456')).toBe('error:invalid');
    expect(read('1234,567,890')).toBe('error:invalid');
    expect(read('0,123,456')).toBe('error:invalid');
    expect(read(',123,456')).toBe('error:invalid');
  });

  it('mezcla de separadores con más de un decimal', () => {
    expect(read('1.2.3,4')).toBe('error:invalid');
    expect(read('1,234.567,8')).toBe('error:invalid');
    expect(read('1,2,3.4')).toBe('error:invalid');
    expect(read('1,234,5.6')).toBe('error:invalid');
    expect(read('12,34.5,6')).toBe('error:invalid');
  });

  it('respeta los límites de la columna', () => {
    expect(read('1234567890123', LIMITS)).toBe('error:too-large');
    expect(read('123456789012', LIMITS)).toBe('123456789012');
    expect(read('0.123456789', LIMITS)).toBe('error:too-many-decimals');
    expect(read('0.12345678', LIMITS)).toBe('0.12345678');
  });

  it('los ceros decimales de más no cuentan para el límite de decimales', () => {
    expect(read('1.1000000000', LIMITS)).toBe('1.1');
  });

  it('el mensaje de decimales distingue singular y plural', () => {
    const one = parseDecimalInput('1.25', { maxIntegerDigits: 4, maxDecimals: 1 });
    expect(one.ok).toBe(false);
    if (!one.ok) expect(one.message).toBe('Máximo 1 decimal');
    const many = parseDecimalInput('1.234', { maxIntegerDigits: 4, maxDecimals: 2 });
    expect(many.ok).toBe(false);
    if (!many.ok) expect(many.message).toBe('Máximo 2 decimales');
  });
});

describe('isZeroDecimal', () => {
  it('detecta el cero en texto canónico', () => {
    expect(isZeroDecimal('0')).toBe(true);
    expect(isZeroDecimal('0.000')).toBe(true);
    expect(isZeroDecimal('0.001')).toBe(false);
    expect(isZeroDecimal('10')).toBe(false);
  });
});

describe('parsePositiveInteger', () => {
  it('acepta enteros positivos', () => {
    expect(parsePositiveInteger('4')).toEqual({ ok: true, value: 4 });
    expect(parsePositiveInteger('  20 ')).toEqual({ ok: true, value: 20 });
  });

  it('rechaza vacío, decimales, cero, signos y números enormes', () => {
    expect(parsePositiveInteger('')).toMatchObject({ ok: false });
    expect(parsePositiveInteger('1.5')).toMatchObject({ ok: false });
    expect(parsePositiveInteger('1,5')).toMatchObject({ ok: false });
    expect(parsePositiveInteger('2.0')).toMatchObject({ ok: false });
    expect(parsePositiveInteger('0')).toMatchObject({
      ok: false,
      message: 'Debe ser mayor que cero',
    });
    expect(parsePositiveInteger('-3')).toMatchObject({ ok: false });
    expect(parsePositiveInteger('abc')).toMatchObject({ ok: false });
    expect(parsePositiveInteger('1000001')).toMatchObject({ ok: false });
    expect(parsePositiveInteger('1000000')).toEqual({ ok: true, value: 1_000_000 });
  });

  it('acepta otro máximo', () => {
    expect(parsePositiveInteger('11', 10)).toMatchObject({ ok: false });
    expect(parsePositiveInteger('10', 10)).toEqual({ ok: true, value: 10 });
  });
});

describe('aritmética decimal exacta', () => {
  const dec = decFromCanonical;

  it('lee un texto canónico', () => {
    expect(dec('10')).toEqual({ units: 10n, scale: 0 });
    expect(dec('10.25')).toEqual({ units: 1025n, scale: 2 });
    expect(dec('0.005')).toEqual({ units: 5n, scale: 3 });
  });

  it('multiplica sin errores de coma flotante', () => {
    // 0.1 × 0.2 en coma flotante es 0.020000000000000004.
    expect(decFormat(decMul(dec('0.1'), dec('0.2')), 2)).toBe('0.02');
    expect(decMul(dec('0.1'), dec('0.2'))).toEqual({ units: 2n, scale: 2 });
    expect(decFormat(decMul(dec('3.5'), dec('61000')), 2)).toBe('213,500.00');
  });

  it('suma y resta alineando decimales', () => {
    expect(decFormat(decAdd(dec('0.1'), dec('0.2')), 1)).toBe('0.3');
    expect(decFormat(decAdd(dec('1500'), dec('1.25')), 2)).toBe('1,501.25');
    expect(decFormat(decSub(dec('10'), dec('0.005')), 3)).toBe('9.995');
    expect(decFormat(decSub(dec('1'), dec('2.5')), 2)).toBe('-1.50');
  });

  it('redondea la mitad hacia arriba (lejos de cero)', () => {
    expect(decFormat(dec('1.005'), 2)).toBe('1.01');
    expect(decFormat(dec('1.004'), 2)).toBe('1.00');
    expect(decFormat(decSub(dec('0'), dec('1.005')), 2)).toBe('-1.01');
    expect(decRound(dec('2.5'), 0)).toEqual({ units: 3n, scale: 0 });
  });

  it('no redondea si ya cabe', () => {
    const value = dec('1.5');
    expect(decRound(value, 4)).toBe(value);
  });

  it('formatea con es-MX: coma de miles, punto decimal y relleno de ceros', () => {
    expect(decFormat(dec('1234567.5'), 2)).toBe('1,234,567.50');
    expect(decFormat(dec('999'), 0)).toBe('999');
    expect(decFormat(dec('1000'), 0)).toBe('1,000');
    expect(decFormat(dec('0.5'), 3)).toBe('0.500');
    expect(decFormat(dec('0'), 2)).toBe('0.00');
  });

  it('un valor negativo que redondea a cero no lleva signo', () => {
    expect(decFormat(decSub(dec('0'), dec('0.004')), 2)).toBe('0.00');
  });

  it('formatDecimalText conserva los decimales que tiene y pone al menos los mínimos', () => {
    expect(formatDecimalText('1234.5')).toBe('1,234.5');
    expect(formatDecimalText('10')).toBe('10');
    expect(formatDecimalText('10', 2)).toBe('10.00');
    expect(formatDecimalText('0.1234567891')).toBe('0.1234567891');
    // La API puede mandar ceros de más: no se enseñan.
    expect(formatDecimalText('10.5000')).toBe('10.5');
    expect(formatDecimalText('10.0000')).toBe('10');
    expect(formatDecimalText('10.5000', 2)).toBe('10.50');
    expect(formatDecimalText('150.00000000', 2)).toBe('150.00');
  });
});

describe('trimDecimalText', () => {
  it('quita los ceros de más', () => {
    expect(trimDecimalText('200.00000000')).toBe('200');
    expect(trimDecimalText('10.50')).toBe('10.5');
    expect(trimDecimalText('-3.0')).toBe('-3');
    expect(trimDecimalText('0.125')).toBe('0.125');
  });

  it('lo que no es un decimal en texto se devuelve igual (sin espacios de los lados)', () => {
    expect(trimDecimalText('hola')).toBe('hola');
    expect(trimDecimalText('  12,50 ')).toBe('12,50');
  });
});
