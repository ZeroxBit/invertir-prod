import { describe, expect, it } from 'vitest';
import { describeGauge, describeTally, formatOscillatorValue, formatScore } from './format';
import { makeTally } from '../test-fixtures';

describe('formatOscillatorValue', () => {
  it('usa 2 decimales', () => {
    expect(formatOscillatorValue(72.456)).toBe('72.46');
    expect(formatOscillatorValue(-1.2)).toBe('-1.20');
    expect(formatOscillatorValue(0)).toBe('0.00');
    expect(formatOscillatorValue(1234.5)).toBe('1,234.50');
  });

  it('los valores pequeños de una divisa llevan 2 cifras significativas en vez de 0.00', () => {
    expect(formatOscillatorValue(0.0012)).toBe('0.0012');
    expect(formatOscillatorValue(-0.00045)).toBe('-0.00045');
    expect(formatOscillatorValue(0.05)).toBe('0.050');
    expect(formatOscillatorValue(0.1)).toBe('0.10');
  });

  it('sin valor muestra una raya', () => {
    expect(formatOscillatorValue(null)).toBe('—');
    expect(formatOscillatorValue(undefined)).toBe('—');
    expect(formatOscillatorValue(Number.NaN)).toBe('—');
  });
});

describe('describeTally', () => {
  it('escribe compras, ventas y neutrales', () => {
    expect(describeTally({ buy: 9, sell: 2, neutral: 3 })).toBe(
      '9 compras · 2 ventas · 3 neutrales',
    );
  });

  it('usa el singular con un solo indicador y el plural con cero', () => {
    expect(describeTally({ buy: 1, sell: 1, neutral: 1 })).toBe('1 compra · 1 venta · 1 neutral');
    expect(describeTally({ buy: 0, sell: 0, neutral: 0 })).toBe(
      '0 compras · 0 ventas · 0 neutrales',
    );
  });
});

describe('formatScore', () => {
  it('lleva signo y 2 decimales', () => {
    expect(formatScore(0.623)).toBe('+0.62');
    expect(formatScore(-0.3)).toBe('-0.30');
    expect(formatScore(0)).toBe('0.00');
    expect(formatScore(0.001)).toBe('0.00');
    expect(formatScore(Number.NaN)).toBe('0.00');
  });
});

describe('describeGauge', () => {
  it('describe señal, puntuación, escala y recuento', () => {
    expect(
      describeGauge(
        'Resumen',
        makeTally({ signal: 'strong_buy', score: 0.62, buy: 12, sell: 2, neutral: 3 }),
      ),
    ).toBe(
      'Resumen: Compra fuerte. Puntuación +0.62 en una escala de -1 (venta fuerte) a 1 (compra fuerte). 12 compras · 2 ventas · 3 neutrales.',
    );
  });

  it('sin datos lo dice', () => {
    expect(describeGauge('Osciladores', null)).toBe('Osciladores: sin datos suficientes.');
  });
});
