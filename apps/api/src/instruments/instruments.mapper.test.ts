import { describe, expect, it } from 'vitest';

import {
  toInstrument,
  toInstrumentDetail,
  toInstrumentSummary,
  toQuote,
} from './instruments.mapper';
import type { InstrumentRecord, QuoteRecord, SearchRow } from './instruments.types';

const QUOTE_RECORD: QuoteRecord = {
  price: 190.5,
  change: 1.5,
  changePercent: 0.79,
  volume: 52_000_000,
  previousClose: 189,
  dayHigh: 191.2,
  dayLow: 188.7,
  quotedAt: new Date('2026-03-02T21:00:00.000Z'),
};

const AAPL: InstrumentRecord = {
  id: 1,
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  micCode: 'XNGS',
  type: 'stock',
  currency: 'USD',
  country: 'United States',
  sector: 'Technology',
  industry: 'Consumer Electronics',
  isin: 'US0378331005',
  quoteLatest: QUOTE_RECORD,
};

const EUR_USD: InstrumentRecord = {
  id: 2,
  symbol: 'EUR/USD',
  name: 'Euro / US Dollar',
  exchange: 'FOREX',
  micCode: null,
  type: 'forex',
  currency: 'USD',
  country: null,
  sector: null,
  industry: null,
  isin: null,
  quoteLatest: null,
};

describe('toQuote', () => {
  it('copia los números y pone en updatedAt el momento de la cotización en ISO 8601', () => {
    expect(toQuote('AAPL', QUOTE_RECORD)).toEqual({
      symbol: 'AAPL',
      price: 190.5,
      change: 1.5,
      changePercent: 0.79,
      volume: 52_000_000,
      previousClose: 189,
      dayHigh: 191.2,
      dayLow: 188.7,
      updatedAt: '2026-03-02T21:00:00.000Z',
    });
  });
});

describe('toInstrumentSummary', () => {
  it('incluye micCode si lo hay', () => {
    const row: SearchRow = {
      symbol: 'AAPL',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      type: 'stock',
      currency: 'USD',
      micCode: 'XNGS',
    };

    expect(toInstrumentSummary(row)).toEqual({
      symbol: 'AAPL',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      type: 'stock',
      currency: 'USD',
      micCode: 'XNGS',
    });
  });

  it('omite micCode (no lo deja a null) si el instrumento no lo tiene', () => {
    const summary = toInstrumentSummary({
      symbol: 'EUR/USD',
      name: 'Euro / US Dollar',
      exchange: 'FOREX',
      type: 'forex',
      currency: 'USD',
      micCode: null,
    });

    expect(summary).not.toHaveProperty('micCode');
  });
});

describe('toInstrument', () => {
  it('omite los campos opcionales que son null en la BD', () => {
    const instrument = toInstrument(EUR_USD);

    expect(instrument).toEqual({
      symbol: 'EUR/USD',
      name: 'Euro / US Dollar',
      exchange: 'FOREX',
      type: 'forex',
      currency: 'USD',
    });
    expect(JSON.parse(JSON.stringify(instrument))).toEqual(instrument);
  });

  it('no filtra el id interno ni otros campos de la BD', () => {
    expect(toInstrument(AAPL)).not.toHaveProperty('id');
    expect(toInstrument(AAPL)).not.toHaveProperty('quoteLatest');
  });
});

describe('toInstrumentDetail', () => {
  it('incluye todos los campos, la cotización e intraday', () => {
    expect(toInstrumentDetail(AAPL, true)).toEqual({
      symbol: 'AAPL',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      type: 'stock',
      currency: 'USD',
      country: 'United States',
      sector: 'Technology',
      industry: 'Consumer Electronics',
      isin: 'US0378331005',
      micCode: 'XNGS',
      quote: toQuote('AAPL', QUOTE_RECORD),
      intraday: true,
    });
  });

  it('devuelve quote null si no hay cotización', () => {
    expect(toInstrumentDetail(EUR_USD, true).quote).toBeNull();
  });

  it('refleja intraday false para los instrumentos solo diarios', () => {
    expect(toInstrumentDetail({ ...AAPL, symbol: 'CSPX.L' }, false).intraday).toBe(false);
  });
});
