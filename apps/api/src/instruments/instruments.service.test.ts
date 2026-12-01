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
    isTracked: true,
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
  const findStats = vi.fn<InstrumentsRepository['findStats']>();
  const NOW = new Date('2026-12-01T15:00:00.000Z');
  let service: InstrumentsService;

  beforeEach(() => {
    findBySymbol.mockReset();
    search.mockReset();
    findCandles.mockReset();
    findStats.mockReset();
    findStats.mockResolvedValue({ high: null, low: null, sessions: 0, averageVolume: null });
    service = new InstrumentsService(
      { findBySymbol, search, findCandles, findStats } as unknown as InstrumentsRepository,
      () => NOW,
    );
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

    it('incluye tracked y las estadísticas calculadas con las velas de los últimos 365 días', async () => {
      findBySymbol.mockResolvedValue(record());
      findStats.mockResolvedValue({ high: 199.6, low: 124.2, sessions: 251, averageVolume: 6.1e7 });

      const detail = await service.getDetail('AAPL');

      expect(findStats).toHaveBeenCalledTimes(1);
      expect(findStats).toHaveBeenCalledWith(1, new Date('2025-12-01T15:00:00.000Z'));
      expect(detail).toMatchObject({
        tracked: true,
        stats: {
          fiftyTwoWeekHigh: 199.6,
          fiftyTwoWeekLow: 124.2,
          averageVolume30d: 6.1e7,
          sessions: 251,
        },
      });
    });

    it('stats es null si no hay velas diarias, y tracked false si no se sigue', async () => {
      findBySymbol.mockResolvedValue(record({ isTracked: false, quoteLatest: null }));

      const detail = await service.getDetail('AAPL');

      expect(detail).toMatchObject({ tracked: false, stats: null, quote: null });
    });

    it('conserva el volumen medio nulo de las divisas y la cripto', async () => {
      findBySymbol.mockResolvedValue(record({ symbol: 'BTC/USD', type: 'crypto' }));
      findStats.mockResolvedValue({
        high: 99_000,
        low: 40_000,
        sessions: 365,
        averageVolume: null,
      });

      const detail = await service.getDetail('BTC/USD');

      expect(detail.stats).toEqual({
        fiftyTwoWeekHigh: 99_000,
        fiftyTwoWeekLow: 40_000,
        averageVolume30d: null,
        sessions: 365,
      });
    });

    it('hace una sola consulta de estadísticas y ninguna en la cotización ni en las velas', async () => {
      findBySymbol.mockResolvedValue(record());
      findCandles.mockResolvedValue([]);

      await service.getQuote('AAPL');
      await service.getCandles('AAPL', { interval: '1d' } as CandlesQueryDto);

      expect(findStats).not.toHaveBeenCalled();
    });

    it('con un instrumento que no existe no calcula estadísticas', async () => {
      findBySymbol.mockResolvedValue(null);

      await expect(service.getDetail('NOPE')).rejects.toThrow(NotFoundException);
      expect(findStats).not.toHaveBeenCalled();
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
        // AAPL tiene intradía: la vela diaria incluye la provisional (fecha de Nueva York).
        plan: { kind: 'direct', source: 'candles_1d', provisionalTimezone: 'America/New_York' },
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

    describe('vela diaria provisional', () => {
      const planOf = async (symbol: string, interval: '1d' | '1w' | '1M' | '1m' | '1h') => {
        findCandles.mockResolvedValue([]);
        await service.getCandles(symbol, { interval } as CandlesQueryDto);
        return (findCandles.mock.calls.at(-1)?.[0] as { plan: unknown }).plan;
      };

      it.each(['1d', '1w', '1M'] as const)(
        '%s de una acción con intradía lleva la provisional con la zona de Nueva York',
        async (interval) => {
          findBySymbol.mockResolvedValue(record());

          expect(await planOf('AAPL', interval)).toMatchObject({
            provisionalTimezone: 'America/New_York',
          });
        },
      );

      it.each(['1d', '1w', '1M'] as const)(
        '%s de una divisa lleva la provisional con fecha UTC',
        async (interval) => {
          findBySymbol.mockResolvedValue(
            record({ id: 2, symbol: 'EUR/USD', type: 'forex', micCode: null }),
          );

          expect(await planOf('EUR/USD', interval)).toMatchObject({ provisionalTimezone: 'UTC' });
        },
      );

      it('la cripto también usa la fecha UTC', async () => {
        findBySymbol.mockResolvedValue(record({ id: 4, symbol: 'BTC/USD', type: 'crypto' }));

        expect(await planOf('BTC/USD', '1d')).toMatchObject({ provisionalTimezone: 'UTC' });
      });

      it.each(['1d', '1w', '1M'] as const)(
        '%s de un instrumento sin intradía (ETF irlandés) no lleva provisional',
        async (interval) => {
          findBySymbol.mockResolvedValue(CSPX);

          expect(await planOf('CSPX.L', interval)).not.toHaveProperty('provisionalTimezone');
        },
      );

      it.each(['1m', '1h'] as const)('%s no lleva provisional', async (interval) => {
        findBySymbol.mockResolvedValue(record());

        expect(await planOf('AAPL', interval)).not.toHaveProperty('provisionalTimezone');
      });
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
