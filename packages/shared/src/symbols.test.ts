import { describe, expect, it } from 'vitest';

import { MAX_SYMBOLS_PER_REQUEST, isValidSymbol, normalizeSymbol } from './symbols';

describe('normalizeSymbol', () => {
  it.each([
    [' aapl ', 'AAPL'],
    ['eur/usd', 'EUR/USD'],
    ['brk.b', 'BRK.B'],
    ['AAPL', 'AAPL'],
    ['  btc / usd ', 'BTC/USD'],
    ['\taapl\n', 'AAPL'],
    ['', ''],
  ])('normaliza %j como %j', (input, expected) => {
    expect(normalizeSymbol(input)).toBe(expected);
  });

  it('es idempotente', () => {
    const once = normalizeSymbol(' bf-b ');
    expect(normalizeSymbol(once)).toBe(once);
  });
});

describe('isValidSymbol', () => {
  it.each(['AAPL', 'BRK.B', 'EUR/USD', 'BTC/USD', 'BF-B', 'A', '3M', 'A'.repeat(20)])(
    'acepta el símbolo válido %j',
    (value) => {
      expect(isValidSymbol(value)).toBe(true);
    },
  );

  it.each([
    '',
    'aapl',
    'Aapl',
    'AA PL',
    ' AAPL',
    'AAPL ',
    'AAPL\n',
    '../',
    '../etc',
    '.AAPL',
    '/USD',
    '-AAPL',
    'A..B',
    'A/../B',
    'AA$PL',
    'A'.repeat(21),
  ])('rechaza el string inválido %j', (value) => {
    expect(isValidSymbol(value)).toBe(false);
  });

  it.each([null, undefined, 5, {}, [], ['AAPL'], true])(
    'rechaza el valor no string %j',
    (value) => {
      expect(isValidSymbol(value)).toBe(false);
    },
  );

  it('acepta el resultado de normalizar una entrada válida', () => {
    expect(isValidSymbol(normalizeSymbol(' brk.b '))).toBe(true);
  });
});

describe('MAX_SYMBOLS_PER_REQUEST', () => {
  it('es 50', () => {
    expect(MAX_SYMBOLS_PER_REQUEST).toBe(50);
  });
});
