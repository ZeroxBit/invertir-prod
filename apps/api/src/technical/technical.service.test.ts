import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TECHNICAL_TIMEFRAMES, type Candle } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DAILY_ONLY_ERROR } from '../instruments/instruments.service';
import type { InstrumentsRepository } from '../instruments/instruments.repository';
import type { InstrumentRecord } from '../instruments/instruments.types';
import {
  TECHNICAL_CACHE_MAX_ENTRIES,
  TECHNICAL_CACHE_TTL_MS,
  TechnicalService,
} from './technical.service';

const record = (overrides: Partial<InstrumentRecord> = {}): InstrumentRecord => ({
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
  quoteLatest: null,
  ...overrides,
});

const AAPL = record();
const CSPX = record({ id: 3, symbol: 'CSPX.L', type: 'etf', micCode: 'XLON' });
const EURUSD = record({ id: 2, symbol: 'EUR/USD', type: 'forex', micCode: null });

const candles = (n: number, base = 100): Candle[] =>
  Array.from({ length: n }, (_unused, i) => ({
    time: 1_780_000_000 + i * 86_400,
    open: base + i,
    high: base + i + 1,
    low: base + i - 1,
    close: base + i + 0.5,
    volume: 1000,
  }));

describe('TechnicalService', () => {
  const findBySymbol = vi.fn<InstrumentsRepository['findBySymbol']>();
  const findCandles = vi.fn<InstrumentsRepository['findCandles']>();
  let time: number;
  let service: TechnicalService;

  beforeEach(() => {
    findBySymbol.mockReset();
    findCandles.mockReset();
    findBySymbol.mockImplementation((symbol) =>
      Promise.resolve([AAPL, CSPX, EURUSD].find((r) => r.symbol === symbol) ?? null),
    );
    findCandles.mockImplementation(() => Promise.resolve(candles(250)));
    time = Date.parse('2026-12-01T15:00:00.000Z');
    service = new TechnicalService(
      { findBySymbol, findCandles } as unknown as InstrumentsRepository,
      () => new Date(time),
    );
  });

  describe('getAnalysis', () => {
    it('usa la temporalidad 1d por defecto', async () => {
      const analysis = await service.getAnalysis('AAPL');

      expect(analysis.interval).toBe('1d');
      expect(analysis).toMatchObject({ symbol: 'AAPL', available: true, candles: 250 });
    });

    it('pide como mucho 300 velas con el plan de /candles, incluida la provisional del día', async () => {
      await service.getAnalysis('AAPL', '1d');
      await service.getAnalysis('AAPL', '1h');

      expect(findCandles).toHaveBeenNthCalledWith(1, {
        instrumentId: 1,
        plan: { kind: 'direct', source: 'candles_1d', provisionalTimezone: 'America/New_York' },
        limit: 300,
      });
      expect(findCandles).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          instrumentId: 1,
          limit: 300,
          plan: expect.objectContaining({ kind: 'bucket', source: 'candles_1m', width: '1 hour' }),
        }),
      );
    });

    it('las semanas y los meses salen de las velas diarias, también con la provisional', async () => {
      await service.getAnalysis('AAPL', '1w');
      await service.getAnalysis('AAPL', '1M');

      for (const call of findCandles.mock.calls) {
        expect(call[0].plan).toMatchObject({
          source: 'candles_1d',
          provisionalTimezone: 'America/New_York',
        });
      }
    });

    it('alinea las velas intradía de una divisa a UTC', async () => {
      await service.getAnalysis('EUR/USD', '4h');

      expect(findCandles.mock.calls[0]?.[0].plan).toMatchObject({ timezone: 'UTC' });
    });

    it('responde 404 si el instrumento no existe', async () => {
      findBySymbol.mockResolvedValue(null);

      const error = await service.getAnalysis('NOPE').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe('No existe el instrumento NOPE');
      expect(findCandles).not.toHaveBeenCalled();
    });

    it.each(['5m', '15m', '30m', '1h', '4h'] as const)(
      'responde 400 con el mensaje de solo velas diarias si se pide %s de un ETF irlandés',
      async (interval) => {
        const error = await service.getAnalysis('CSPX.L', interval).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toBe(
          'Este instrumento solo tiene velas diarias (1d, 1w, 1M)',
        );
        expect((error as BadRequestException).message).toBe(DAILY_ONLY_ERROR);
        expect(findCandles).not.toHaveBeenCalled();
      },
    );

    it.each(['1d', '1w', '1M'] as const)(
      'un ETF irlandés sí tiene análisis %s',
      async (interval) => {
        const analysis = await service.getAnalysis('CSPX.L', interval);

        expect(analysis.available).toBe(true);
        expect(findCandles.mock.calls[0]?.[0].plan).not.toHaveProperty('provisionalTimezone');
      },
    );

    it('sin velas devuelve available=false con listas vacías y sin resumen (no es un error)', async () => {
      findCandles.mockResolvedValue([]);

      const analysis = await service.getAnalysis('AAPL', '1d');

      expect(analysis).toEqual({
        symbol: 'AAPL',
        interval: '1d',
        available: false,
        asOf: null,
        price: null,
        candles: 0,
        summary: null,
        movingAverages: [],
        oscillators: [],
        pivots: [],
      });
    });

    it('un error del repositorio se propaga y no se guarda en caché', async () => {
      findCandles.mockRejectedValueOnce(new Error('BD caída'));

      await expect(service.getAnalysis('AAPL', '1d')).rejects.toThrow('BD caída');
      const retry = await service.getAnalysis('AAPL', '1d');

      expect(retry.available).toBe(true);
      expect(findCandles).toHaveBeenCalledTimes(2);
    });
  });

  describe('caché por (símbolo, intervalo)', () => {
    it('un acierto no vuelve a consultar ni al instrumento ni a las velas', async () => {
      const first = await service.getAnalysis('AAPL', '1d');
      const second = await service.getAnalysis('AAPL', '1d');

      expect(second).toBe(first);
      expect(findBySymbol).toHaveBeenCalledTimes(1);
      expect(findCandles).toHaveBeenCalledTimes(1);
    });

    it('la vida es de 60 s: a los 59,999 s sigue en caché y a los 60 s se recalcula', async () => {
      expect(TECHNICAL_CACHE_TTL_MS).toBe(60_000);
      await service.getAnalysis('AAPL', '1d');

      time += 59_999;
      await service.getAnalysis('AAPL', '1d');
      expect(findCandles).toHaveBeenCalledTimes(1);

      time += 1;
      await service.getAnalysis('AAPL', '1d');
      expect(findCandles).toHaveBeenCalledTimes(2);
    });

    it('al recalcular usa las velas nuevas', async () => {
      await service.getAnalysis('AAPL', '1d');
      findCandles.mockResolvedValue(candles(120));

      time += 60_000;
      const fresh = await service.getAnalysis('AAPL', '1d');

      expect(fresh.candles).toBe(120);
    });

    it('cada símbolo y cada intervalo tienen su propia entrada', async () => {
      await service.getAnalysis('AAPL', '1d');
      await service.getAnalysis('AAPL', '1w');
      await service.getAnalysis('EUR/USD', '1d');
      await service.getAnalysis('AAPL', '1d');
      await service.getAnalysis('AAPL', '1w');

      expect(findCandles).toHaveBeenCalledTimes(3);
    });

    it('el intervalo por defecto y el explícito 1d comparten entrada', async () => {
      await service.getAnalysis('AAPL');
      await service.getAnalysis('AAPL', '1d');

      expect(findCandles).toHaveBeenCalledTimes(1);
    });

    it('también guarda en caché el "sin velas"', async () => {
      findCandles.mockResolvedValue([]);

      await service.getAnalysis('AAPL', '1d');
      await service.getAnalysis('AAPL', '1d');

      expect(findCandles).toHaveBeenCalledTimes(1);
    });

    it('un 404 o un 400 no se guardan: se vuelven a comprobar', async () => {
      await expect(service.getAnalysis('CSPX.L', '1h')).rejects.toThrow(BadRequestException);
      await expect(service.getAnalysis('CSPX.L', '1h')).rejects.toThrow(BadRequestException);

      expect(findBySymbol).toHaveBeenCalledTimes(2);
    });

    it('dos peticiones simultáneas del mismo análisis comparten un solo cálculo', async () => {
      let release: (value: Candle[]) => void = () => undefined;
      findCandles.mockImplementation(() => new Promise<Candle[]>((resolve) => (release = resolve)));

      const first = service.getAnalysis('AAPL', '1d');
      const second = service.getAnalysis('AAPL', '1d');
      await vi.waitFor(() => expect(findCandles).toHaveBeenCalledTimes(1));
      release(candles(250));

      expect(await first).toBe(await second);
      expect(findCandles).toHaveBeenCalledTimes(1);
      expect(findBySymbol).toHaveBeenCalledTimes(1);
    });

    it('si el cálculo compartido falla, fallan las dos y la siguiente petición lo reintenta', async () => {
      let fail: (error: Error) => void = () => undefined;
      findCandles.mockImplementationOnce(
        () => new Promise<Candle[]>((_resolve, reject) => (fail = reject)),
      );

      const first = service.getAnalysis('AAPL', '1d');
      const second = service.getAnalysis('AAPL', '1d');
      await vi.waitFor(() => expect(findCandles).toHaveBeenCalledTimes(1));
      fail(new Error('boom'));

      await expect(first).rejects.toThrow('boom');
      await expect(second).rejects.toThrow('boom');
      await expect(service.getAnalysis('AAPL', '1d')).resolves.toMatchObject({ available: true });
    });

    it(`el tamaño está acotado a ${TECHNICAL_CACHE_MAX_ENTRIES} entradas`, async () => {
      expect(TECHNICAL_CACHE_MAX_ENTRIES).toBe(500);
      findBySymbol.mockImplementation((symbol) => Promise.resolve(record({ id: 9, symbol })));

      for (let i = 0; i < TECHNICAL_CACHE_MAX_ENTRIES + 5; i++) {
        await service.getAnalysis(`S${i}`, '1d');
      }
      // Las más antiguas se descartaron y hay que recalcularlas; las más recientes siguen en caché.
      findCandles.mockClear();
      await service.getAnalysis(`S${TECHNICAL_CACHE_MAX_ENTRIES + 4}`, '1d');
      expect(findCandles).not.toHaveBeenCalled();
      await service.getAnalysis('S0', '1d');
      expect(findCandles).toHaveBeenCalledTimes(1);
    });
  });

  describe('getSummary', () => {
    it('devuelve las 8 temporalidades, en su orden, con la señal global de cada una', async () => {
      const summary = await service.getSummary('AAPL');

      expect(summary.symbol).toBe('AAPL');
      expect(summary.items.map((item) => item.interval)).toEqual([...TECHNICAL_TIMEFRAMES]);
      for (const item of summary.items) {
        expect(item.available).toBe(true);
        expect(item.overall).toMatchObject({
          signal: expect.any(String),
          score: expect.any(Number),
          buy: expect.any(Number),
        });
      }
      expect(findCandles).toHaveBeenCalledTimes(8);
    });

    it('la señal de cada temporalidad es la del resumen de su análisis', async () => {
      const summary = await service.getSummary('AAPL');
      const analysis = await service.getAnalysis('AAPL', '1d');

      expect(summary.items.find((item) => item.interval === '1d')?.overall).toEqual(
        analysis.summary?.overall,
      );
    });

    it('comparte la caché con /technical: lo calculado en el resumen no se vuelve a pedir', async () => {
      await service.getSummary('AAPL');
      findCandles.mockClear();

      await service.getAnalysis('AAPL', '1h');
      await service.getSummary('AAPL');

      expect(findCandles).not.toHaveBeenCalled();
    });

    it('busca el instrumento una sola vez para las 8 temporalidades', async () => {
      await service.getSummary('AAPL');

      expect(findBySymbol).toHaveBeenCalledTimes(1);
    });

    it('con todo en caché no consulta la base de datos', async () => {
      await service.getSummary('AAPL');
      findBySymbol.mockClear();
      findCandles.mockClear();

      await service.getSummary('AAPL');

      expect(findBySymbol).not.toHaveBeenCalled();
      expect(findCandles).not.toHaveBeenCalled();
    });

    it('un ETF irlandés: las intradía salen como no disponibles SIN consultar; solo se piden las 3 diarias', async () => {
      const summary = await service.getSummary('CSPX.L');

      expect(summary.items.map((item) => [item.interval, item.available])).toEqual([
        ['5m', false],
        ['15m', false],
        ['30m', false],
        ['1h', false],
        ['4h', false],
        ['1d', true],
        ['1w', true],
        ['1M', true],
      ]);
      for (const item of summary.items.filter((entry) => !entry.available)) {
        expect(item.overall).toBeNull();
      }
      expect(findCandles).toHaveBeenCalledTimes(3);
      expect(findCandles.mock.calls.every((call) => call[0].plan.source === 'candles_1d')).toBe(
        true,
      );
    });

    it('las temporalidades sin velas salen como no disponibles, con overall null', async () => {
      findCandles.mockImplementation(({ plan }) =>
        Promise.resolve(plan.source === 'candles_1d' ? candles(250) : []),
      );

      const summary = await service.getSummary('AAPL');

      expect(summary.items.filter((item) => item.available).map((item) => item.interval)).toEqual([
        '1d',
        '1w',
        '1M',
      ]);
      expect(summary.items.find((item) => item.interval === '5m')).toEqual({
        interval: '5m',
        available: false,
        overall: null,
      });
    });

    it('responde 404 si el instrumento no existe', async () => {
      findBySymbol.mockResolvedValue(null);

      await expect(service.getSummary('NOPE')).rejects.toThrow(NotFoundException);
    });

    it('un error del repositorio se propaga', async () => {
      findCandles.mockRejectedValue(new Error('BD caída'));

      await expect(service.getSummary('AAPL')).rejects.toThrow('BD caída');
    });
  });
});
