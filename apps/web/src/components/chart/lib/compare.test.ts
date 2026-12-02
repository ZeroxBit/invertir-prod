import { describe, expect, it } from 'vitest';
import { makeCandle } from './test-helpers';
import {
  MAX_COMPARE,
  baseClose,
  compareBlockedReason,
  compareHref,
  parseCompare,
  percentAt,
  percentFromBase,
  serializeCompare,
} from './compare';

describe('parseCompare', () => {
  it('lee los símbolos separados por comas', () => {
    expect(parseCompare('MSFT,SPY', 'AAPL')).toEqual(['MSFT', 'SPY']);
    expect(parseCompare('msft, spy ', 'AAPL')).toEqual(['MSFT', 'SPY']);
  });

  it('los pares usan _ en la URL (y también se acepta la barra)', () => {
    expect(parseCompare('EUR_USD,BTC/USD', 'AAPL')).toEqual(['EUR/USD', 'BTC/USD']);
    expect(parseCompare('EUR%2FUSD', 'AAPL')).toEqual(['EUR/USD']);
  });

  it('ignora los inválidos, los repetidos y el propio símbolo principal, sin romperse', () => {
    expect(parseCompare('MSFT,,../x,MSFT,AAPL,aapl,mal símbolo,%E0%A4%A,SPY', 'AAPL')).toEqual([
      'MSFT',
      'SPY',
    ]);
    expect(parseCompare('EUR_USD', 'EUR/USD')).toEqual([]);
  });

  it('no pasa de 3', () => {
    expect(MAX_COMPARE).toBe(3);
    expect(parseCompare('A,B,C,D,E', 'AAPL')).toEqual(['A', 'B', 'C']);
  });

  it('sin valor, nada', () => {
    expect(parseCompare('', 'AAPL')).toEqual([]);
    expect(parseCompare(null, 'AAPL')).toEqual([]);
    expect(parseCompare(undefined, 'AAPL')).toEqual([]);
  });
});

describe('serializeCompare y compareHref', () => {
  it('serializar y leer es la identidad (con pares)', () => {
    const symbols = ['MSFT', 'EUR/USD', 'BRK.B'];
    expect(serializeCompare(symbols)).toBe('MSFT,EUR_USD,BRK.B');
    expect(parseCompare(serializeCompare(symbols), 'AAPL')).toEqual(symbols);
  });

  it('pone el parámetro con la coma tal cual y conserva el resto de la consulta', () => {
    expect(compareHref('/instrumento/AAPL/grafico', '', ['MSFT', 'SPY'])).toBe(
      '/instrumento/AAPL/grafico?comparar=MSFT,SPY',
    );
    expect(compareHref('/x', '?otro=1&comparar=VIEJO', ['SPY'])).toBe('/x?otro=1&comparar=SPY');
  });

  it('sin símbolos quita el parámetro (y la consulta si queda vacía)', () => {
    expect(compareHref('/x', '?comparar=MSFT', [])).toBe('/x');
    expect(compareHref('/x', '?otro=1&comparar=MSFT', [])).toBe('/x?otro=1');
  });
});

describe('porcentajes', () => {
  it('cambio respecto a la base', () => {
    expect(percentFromBase(110, 100)).toBeCloseTo(10, 10);
    expect(percentFromBase(90, 100)).toBeCloseTo(-10, 10);
    expect(percentFromBase(100, 100)).toBe(0);
  });

  it('sin base válida no hay porcentaje', () => {
    expect(percentFromBase(100, 0)).toBeNull();
    expect(percentFromBase(100, null)).toBeNull();
    expect(percentFromBase(100, Number.NaN)).toBeNull();
    expect(percentFromBase(Number.NaN, 100)).toBeNull();
  });

  it('la base es el cierre de la primera vela visible', () => {
    const candles = [10, 20, 30].map((close, i) => makeCandle(i, { close }));
    expect(baseClose(candles, 0)).toBe(10);
    expect(baseClose(candles, 1)).toBe(20);
    expect(baseClose(candles, 99)).toBe(30);
    expect(baseClose([], 0)).toBeNull();
  });

  it('percentAt da el valor de la última vela igual o anterior al instante (horarios distintos)', () => {
    const times = [100, 200, 300];
    const percents = [0, 5, null];
    expect(percentAt(times, percents, null)).toBeNull(); // la última es un hueco
    expect(percentAt(times, percents, 100)).toBe(0);
    expect(percentAt(times, percents, 250)).toBe(5);
    expect(percentAt(times, percents, 300)).toBeNull();
    expect(percentAt(times, percents, 50)).toBeNull(); // antes de la primera vela
    expect(percentAt(times, [0, 5, 7], null)).toBe(7);
    expect(percentAt([], [], 100)).toBeNull();
  });
});

describe('compareBlockedReason', () => {
  it('se puede añadir un símbolo nuevo', () => {
    expect(compareBlockedReason(['MSFT'], 'AAPL', 'SPY')).toBeNull();
  });

  it('explica por qué no: el principal, repetido o el máximo', () => {
    expect(compareBlockedReason([], 'AAPL', 'aapl')).toBe(
      'AAPL es el símbolo principal del gráfico',
    );
    expect(compareBlockedReason(['MSFT'], 'AAPL', 'MSFT')).toBe('Ya comparas MSFT');
    expect(compareBlockedReason(['A', 'B', 'C'], 'AAPL', 'SPY')).toBe(
      'Máximo 3 símbolos: quita alguno para añadir otro',
    );
  });
});
