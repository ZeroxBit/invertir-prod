import { describe, expect, it } from 'vitest';

import type {
  ApiErrorBody,
  CandlesResponse,
  InstrumentDetail,
  InstrumentStats,
  InstrumentSummary,
  SearchResponse,
} from './api';
import type { Instrument } from './market';
import { CANDLES_DEFAULT_LIMIT, CANDLES_MAX_LIMIT } from './api';

describe('límites de velas', () => {
  it('usa 500 por defecto y 5000 como máximo', () => {
    expect(CANDLES_DEFAULT_LIMIT).toBe(500);
    expect(CANDLES_MAX_LIMIT).toBe(5000);
  });

  it('el valor por defecto no supera el máximo', () => {
    expect(CANDLES_DEFAULT_LIMIT).toBeLessThanOrEqual(CANDLES_MAX_LIMIT);
  });
});

describe('contratos de la API', () => {
  it('permiten construir respuestas con la forma esperada', () => {
    const search: SearchResponse = {
      results: [
        {
          symbol: 'AAPL',
          name: 'Apple Inc.',
          exchange: 'NASDAQ',
          type: 'stock',
          currency: 'USD',
          micCode: 'XNGS',
        },
      ],
    };
    const detail: InstrumentDetail = {
      ...search.results[0]!,
      quote: null,
      intraday: true,
      tracked: true,
      stats: null,
    };
    const candles: CandlesResponse = { symbol: 'AAPL', interval: '1d', candles: [] };
    const error: ApiErrorBody = { statusCode: 400, message: ['symbol inválido'] };

    expect(detail.quote).toBeNull();
    expect(detail.intraday).toBe(true);
    expect(detail.tracked).toBe(true);
    expect(detail.stats).toBeNull();
    expect(detail.micCode).toBe('XNGS');
    expect(candles.candles).toHaveLength(0);
    expect(error.statusCode).toBe(400);
  });

  it('las estadísticas admiten un volumen medio nulo (cripto y divisas no tienen volumen)', () => {
    const stats: InstrumentStats = {
      fiftyTwoWeekHigh: 100_000,
      fiftyTwoWeekLow: 50_000,
      averageVolume30d: null,
      sessions: 365,
    };

    expect(stats.averageVolume30d).toBeNull();
    expect(stats.fiftyTwoWeekHigh).toBeGreaterThan(stats.fiftyTwoWeekLow);
  });

  it('micCode es opcional: las divisas y la cripto no lo tienen', () => {
    const stock: Instrument = {
      symbol: 'AAPL',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      type: 'stock',
      currency: 'USD',
      micCode: 'XNGS',
    };
    const forex: InstrumentSummary = {
      symbol: 'EUR/USD',
      name: 'Euro / US Dollar',
      exchange: 'FOREX',
      type: 'forex',
      currency: 'USD',
    };

    expect(stock.micCode).toBe('XNGS');
    expect(forex.micCode).toBeUndefined();
  });
});
