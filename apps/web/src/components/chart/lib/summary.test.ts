import { describe, expect, it } from 'vitest';
import { makeCandle } from './test-helpers';
import { describeChart } from './summary';

const BASE = {
  symbol: 'AAPL',
  interval: '1d',
  chartType: 'candles',
  currency: 'USD',
  type: 'stock',
} as const;

describe('describeChart', () => {
  it('resume símbolo, tipo, intervalo, último cierre y cambio del periodo', () => {
    const text = describeChart({
      ...BASE,
      first: makeCandle(1, { open: 100 }),
      last: makeCandle(2, { close: 110 }),
    });
    // Intl separa la divisa del número con un espacio duro.
    expect(text.replaceAll('\u00a0', ' ')).toBe(
      'Gráfico de AAPL: velas de 1 día. Último cierre: USD 110.00. Cambio del periodo: +10.00%.',
    );
  });

  it('usa el nombre del intervalo y del tipo elegidos', () => {
    const text = describeChart({
      ...BASE,
      interval: '5m',
      chartType: 'heikin-ashi',
      first: makeCandle(1, { open: 100 }),
      last: makeCandle(2, { close: 90 }),
    });
    expect(text).toContain('heikin-ashi de 5 minutos');
    expect(text).toContain('-10.00%');
  });

  it('sin velas dice que no hay datos', () => {
    expect(describeChart({ ...BASE, first: null, last: null })).toBe(
      'Gráfico de AAPL: velas de 1 día. Sin datos.',
    );
  });

  it('con una divisa no pone moneda', () => {
    const text = describeChart({
      ...BASE,
      symbol: 'EUR/USD',
      currency: 'USD',
      type: 'forex',
      first: makeCandle(1, { open: 1.08 }),
      last: makeCandle(2, { close: 1.0854 }),
    });
    expect(text).toContain('Último cierre: 1.08540');
  });
});
