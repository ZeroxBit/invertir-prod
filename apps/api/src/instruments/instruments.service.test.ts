import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { US_SESSION_ORIGIN, US_SESSION_TIMEZONE } from './candle-plan';
import type { CandlesQueryDto } from './dto/candles-query.dto';
import type { SearchQueryDto } from './dto/search-query.dto';
import type { InstrumentsRepository } from './instruments.repository';
import { DAILY_ONLY_ERROR, InstrumentsService } from './instruments.service';
import type { InstrumentRecord, QuoteRecord } from './instruments.types';

const QUOTE: QuoteRecord = {
  price: 190.5,
  change: 1.5,
  changePercent: 0.79,
  volume: 52_000_000,
  previousClose: 189,
  dayHigh: 191.2,
  dayLow: 188.7,
  quotedAt: new Date('2026-03-02T21:00:00.000Z'),
};

function record(overrides: Partial<InstrumentRecord> = {}): InstrumentRecord {
  return {
    id: 1,
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
    country: null,
    sector: null,
    industry: null,
    isin: null,
    quoteLatest: QUOTE,
    ...overrides,
  };
}

const CSPX: InstrumentRecord = record({
  id: 3,
  symbol: 'CSPX.L',
  name: 'iShares Core S&P 500 UCITS ETF',
  exchange: 'LSE',
  micCode: 'XLON',
  type: 'etf',
  currency: 'USD',
  quoteLatest: null,
});

describe('InstrumentsService', () => {
  const findBySymbol = vi.fn<InstrumentsRepository['findBySymbol']>();
  const search = vi.fn<InstrumentsRepository['search']>();
  const findCandles = vi.fn<InstrumentsRepository['findCandles']>();
  let service: InstrumentsService;

  beforeEach(() => {
    findBySymbol.mockReset();
    search.mockReset();
    findCandles.mockReset();
    service = new InstrumentsService({
      findBySymbol,
      search,
      findCandles,
    } as unknown as InstrumentsRepository);
  });

  describe('search', () => {
    it('usa 10 resultados por defecto y mapea las filas', async () => {
      search.mockResolvedValue([
        {
          symbol: 'AAPL',
          name: 'Apple Inc.',
          exchange: 'NASDAQ',
          type: 'stock',
          currency: 'USD',
          micCode: 'XNGS',
        },
      ]);

      const response = await service.search({ q: 'aapl' } as SearchQueryDto);

      expect(search).toHaveBeenCalledWith('aapl', 10);
      expect(response).toEqual({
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
      });
    });

    it('respeta limit y devuelve una lista vacía sin coincidencias', async () => {
      search.mockResolvedValue([]);

      const response = await service.search({ q: 'zzz', limit: 3 } as SearchQueryDto);

      expect(search).toHaveBeenCalledWith('zzz', 3);
      expect(response).toEqual({ results: [] });
    });
  });

  describe('getDetail', () => {
    it('devuelve la ficha con la cotización e intraday true', async () => {
      findBySymbol.mockResolvedValue(record());

      const detail = await service.getDetail('AAPL');

      expect(findBySymbol).toHaveBeenCalledWith('AAPL');
      expect(detail).toMatchObject({
        symbol: 'AAPL',
        intraday: true,
        quote: { symbol: 'AAPL', price: 190.5, updatedAt: '2026-03-02T21:00:00.000Z' },
      });
    });

    it('devuelve intraday false para un ETF irlandés y quote null si no hay cotización', async () => {
      findBySymbol.mockResolvedValue(CSPX);

      const detail = await service.getDetail('CSPX.L');

      expect(detail.intraday).toBe(false);
      expect(detail.quote).toBeNull();
    });

    it('responde 404 si el instrumento no existe', async () => {
      findBySymbol.mockResolvedValue(null);

      const error = await service.getDetail('NOPE').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe('No existe el instrumento NOPE');
    });
  });

  describe('getQuote', () => {
    it('devuelve la cotización', async () => {
      findBySymbol.mockResolvedValue(record());

      await expect(service.getQuote('AAPL')).resolves.toEqual({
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

    it('responde 404 si el instrumento no existe', async () => {
      findBySymbol.mockResolvedValue(null);

      await expect(service.getQuote('NOPE')).rejects.toThrow(NotFoundException);
    });

    it('responde 404 con otro mensaje si el instrumento existe pero no tiene cotización', async () => {
      findBySymbol.mockResolvedValue(CSPX);

      const error = await service.getQuote('CSPX.L').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe('Todavía no hay cotización de CSPX.L');
    });
  });

  describe('getCandles', () => {
    const CANDLES = [
      { time: 1772461800, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
      { time: 1772465400, open: 1.5, high: 3, low: 1, close: 2, volume: 20 },
    ];

    it('lee las velas con el plan del intervalo y los valores por defecto', async () => {
      findBySymbol.mockResolvedValue(record());
      findCandles.mockResolvedValue(CANDLES);

      const response = await service.getCandles('AAPL', { interval: '1h' } as CandlesQueryDto);

      expect(response).toEqual({ symbol: 'AAPL', interval: '1h', candles: CANDLES });
      expect(findCandles).toHaveBeenCalledWith({
        instrumentId: 1,
        plan: {
          kind: 'bucket',
          source: 'candles_1m',
          width: '1 hour',
          timezone: US_SESSION_TIMEZONE,
          origin: US_SESSION_ORIGIN,
        },
        from: undefined,
        to: undefined,
        limit: 500,
      });
    });

    it('convierte from y to a instantes y respeta limit', async () => {
      findBySymbol.mockResolvedValue(record());
      findCandles.mockResolvedValue([]);

      await service.getCandles('AAPL', {
        interval: '1d',
        from: '2026-01-01',
        to: '2026-03-02T09:30:00-05:00',
        limit: 7,
      } as CandlesQueryDto);

      expect(findCandles).toHaveBeenCalledWith({
        instrumentId: 1,
        plan: { kind: 'direct', source: 'candles_1d' },
        from: new Date('2026-01-01T00:00:00.000Z'),
        to: new Date('2026-03-02T14:30:00.000Z'),
        limit: 7,
      });
    });

    it('alinea a UTC las velas intradía de una divisa', async () => {
      findBySymbol.mockResolvedValue(
        record({ id: 2, symbol: 'EUR/USD', type: 'forex', micCode: null }),
      );
      findCandles.mockResolvedValue([]);

      await service.getCandles('EUR/USD', { interval: '4h' } as CandlesQueryDto);

      expect(findCandles).toHaveBeenCalledWith(
        expect.objectContaining({
          plan: expect.objectContaining({ timezone: 'UTC', width: '4 hours' }),
        }),
      );
    });

    it('responde 404 si el instrumento no existe y no lee velas', async () => {
      findBySymbol.mockResolvedValue(null);

      await expect(
        service.getCandles('NOPE', { interval: '1m' } as CandlesQueryDto),
      ).rejects.toThrow(NotFoundException);
      expect(findCandles).not.toHaveBeenCalled();
    });

    it.each(['1m', '5m', '15m', '30m', '1h', '4h'] as const)(
      'responde 400 si se pide %s de un instrumento que solo tiene velas diarias',
      async (interval) => {
        findBySymbol.mockResolvedValue(CSPX);

        const error = await service
          .getCandles('CSPX.L', { interval } as CandlesQueryDto)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toBe(
          'Este instrumento solo tiene velas diarias (1d, 1w, 1M)',
        );
        expect(findCandles).not.toHaveBeenCalled();
      },
    );

    it.each(['1d', '1w', '1M'] as const)(
      'permite pedir %s de un instrumento que solo tiene velas diarias',
      async (interval) => {
        findBySymbol.mockResolvedValue(CSPX);
        findCandles.mockResolvedValue(CANDLES);

        const response = await service.getCandles('CSPX.L', { interval } as CandlesQueryDto);

        expect(response).toEqual({ symbol: 'CSPX.L', interval, candles: CANDLES });
      },
    );

    it('el mensaje del 400 diario está exportado y en español', () => {
      expect(DAILY_ONLY_ERROR).toBe('Este instrumento solo tiene velas diarias (1d, 1w, 1M)');
    });
  });
});
