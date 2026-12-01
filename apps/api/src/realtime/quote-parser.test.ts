import type { Quote } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { parseQuote, parseQuoteJson } from './quote-parser';

const QUOTE: Quote = {
  symbol: 'EUR/USD',
  price: 1.0842,
  change: -0.0013,
  changePercent: -0.12,
  volume: 0,
  previousClose: 1.0855,
  dayHigh: 1.0871,
  dayLow: 1.0829,
  updatedAt: '2026-12-01T10:00:00.000Z',
};

describe('parseQuote', () => {
  it('acepta un Quote válido y devuelve una copia', () => {
    const parsed = parseQuote(QUOTE);

    expect(parsed).toEqual(QUOTE);
    expect(parsed).not.toBe(QUOTE);
  });

  it('descarta los campos que no son de Quote', () => {
    const parsed = parseQuote({ ...QUOTE, secreto: 'x', __proto__: { admin: true } });

    expect(parsed).toEqual(QUOTE);
    expect(parsed).not.toHaveProperty('secreto');
  });

  it('acepta números negativos y cero (cambios, volumen de divisas)', () => {
    expect(parseQuote({ ...QUOTE, change: -5, volume: 0 })).not.toBeNull();
  });

  it.each([
    ['null', null],
    ['un texto', 'AAPL'],
    ['una lista', [QUOTE]],
    ['un número', 3],
  ])('rechaza %s', (_name, value) => {
    expect(parseQuote(value)).toBeNull();
  });

  it.each([
    ['sin símbolo', { ...QUOTE, symbol: undefined }],
    ['símbolo en minúsculas', { ...QUOTE, symbol: 'eur/usd' }],
    ['símbolo con caracteres raros', { ...QUOTE, symbol: 'EUR$USD' }],
    ['símbolo que no es un texto', { ...QUOTE, symbol: 5 }],
    ['price como texto', { ...QUOTE, price: '1.08' }],
    ['price NaN', { ...QUOTE, price: Number.NaN }],
    ['price infinito', { ...QUOTE, price: Number.POSITIVE_INFINITY }],
    ['sin changePercent', { ...QUOTE, changePercent: undefined }],
    ['volume null', { ...QUOTE, volume: null }],
    ['sin previousClose', { ...QUOTE, previousClose: undefined }],
    ['sin dayHigh', { ...QUOTE, dayHigh: undefined }],
    ['sin dayLow', { ...QUOTE, dayLow: undefined }],
    ['sin updatedAt', { ...QUOTE, updatedAt: undefined }],
    ['updatedAt que no es una fecha', { ...QUOTE, updatedAt: 'ayer' }],
    ['updatedAt numérico', { ...QUOTE, updatedAt: 1796000000 }],
  ])('rechaza una cotización %s', (_name, value) => {
    expect(parseQuote(value)).toBeNull();
  });
});

describe('parseQuoteJson', () => {
  it('interpreta el JSON de un Quote', () => {
    expect(parseQuoteJson(JSON.stringify(QUOTE))).toEqual(QUOTE);
  });

  it.each(['', 'no es json', '{', 'null', '[]', '{"symbol":"AAPL"}'])(
    'devuelve null con %j',
    (text) => {
      expect(parseQuoteJson(text)).toBeNull();
    },
  );
});
