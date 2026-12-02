import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  TECHNICAL_TIMEFRAMES,
  type ApiErrorBody,
  type Candle,
  type TechnicalAnalysis,
  type TechnicalSummaryResponse,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { InstrumentsRepository } from '../src/instruments/instruments.repository';
import type { InstrumentRecord } from '../src/instruments/instruments.types';
import { PrismaService } from '../src/prisma/prisma.service';
import { withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP del análisis técnico con el repositorio simulado (sin base de datos). */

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

const CANDLES: Candle[] = Array.from({ length: 250 }, (_unused, i) => ({
  time: 1_780_000_000 + i * 86_400,
  open: 100 + i,
  high: 101 + i,
  low: 99 + i,
  close: 100.5 + i,
  volume: 1000,
}));

describe('Análisis técnico (HTTP, repositorio simulado)', () => {
  let app: INestApplication;
  const findBySymbol = vi.fn<InstrumentsRepository['findBySymbol']>();
  const findCandles = vi.fn<InstrumentsRepository['findCandles']>();

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(InstrumentsRepository)
        .useValue({ findBySymbol, findCandles, search: vi.fn(), findStats: vi.fn() }),
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  // La caché del servicio es de toda la aplicación: cada prueba usa un símbolo distinto.
  let symbolCounter = 0;
  const freshSymbol = () => `T${symbolCounter++}`;

  beforeEach(() => {
    findBySymbol.mockReset();
    findCandles.mockReset();
    findBySymbol.mockImplementation((symbol) =>
      Promise.resolve(
        symbol === 'CSPX.L'
          ? record({ id: 3, symbol, type: 'etf' })
          : symbol === 'NOPE'
            ? null
            : record({ symbol }),
      ),
    );
    findCandles.mockImplementation(() => Promise.resolve(CANDLES));
  });

  describe('GET /api/v1/instruments/:symbol/technical', () => {
    it('responde con el análisis, 1d por defecto, y Cache-Control: public, max-age=30', async () => {
      const symbol = freshSymbol();

      const response = await request(app.getHttpServer())
        .get(`/api/v1/instruments/${symbol}/technical`)
        .expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=30');
      const body = response.body as TechnicalAnalysis;
      expect(body).toMatchObject({
        symbol,
        interval: '1d',
        available: true,
        candles: 250,
        price: 349.5,
      });
      expect(body.movingAverages).toHaveLength(6);
      expect(body.oscillators).toHaveLength(11);
      expect(body.pivots.map((pivot) => pivot.method)).toEqual([
        'classic',
        'fibonacci',
        'camarilla',
        'woodie',
        'demark',
      ]);
      expect(body.summary?.overall.signal).toBeDefined();
    });

    it.each(TECHNICAL_TIMEFRAMES)('acepta interval=%s', async (interval) => {
      const symbol = freshSymbol();

      const response = await request(app.getHttpServer())
        .get(`/api/v1/instruments/${symbol}/technical?interval=${interval}`)
        .expect(200);

      expect((response.body as TechnicalAnalysis).interval).toBe(interval);
    });

    it('pide como mucho 300 velas', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/instruments/${freshSymbol()}/technical?interval=1h`)
        .expect(200);

      expect(findCandles).toHaveBeenCalledWith(expect.objectContaining({ limit: 300 }));
    });

    it('resuelve EUR%2FUSD (Express 5 decodifica la barra)', async () => {
      findBySymbol.mockResolvedValue(record({ id: 2, symbol: 'EUR/USD', type: 'forex' }));

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/EUR%2FUSD/technical?interval=4h')
        .expect(200);

      expect(findBySymbol).toHaveBeenCalledWith('EUR/USD');
      expect((response.body as TechnicalAnalysis).symbol).toBe('EUR/USD');
    });

    it('responde 400 en español con un interval no permitido, sin cachear el error', async () => {
      for (const interval of ['1m', '2h', '1D', '']) {
        const response = await request(app.getHttpServer())
          .get(`/api/v1/instruments/AAPL/technical?interval=${interval}`)
          .expect(400);

        expect((response.body as ApiErrorBody).message).toEqual([
          'interval debe ser uno de: 5m, 15m, 30m, 1h, 4h, 1d, 1w, 1M (1m no tiene análisis técnico)',
        ]);
        expect(response.headers['cache-control']).toBeUndefined();
      }
    });

    it('responde 400 con un símbolo inválido', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/A%24/technical').expect(400);
      expect(findBySymbol).not.toHaveBeenCalled();
    });

    it('responde 404 si el instrumento no existe', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/NOPE/technical')
        .expect(404);

      expect(response.body).toEqual({
        statusCode: 404,
        error: 'Not Found',
        message: 'No existe el instrumento NOPE',
      });
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('responde 400 con el mismo mensaje que /candles si se pide una intradía de un ETF irlandés', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/CSPX.L/technical?interval=1h')
        .expect(400);

      expect(response.body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Este instrumento solo tiene velas diarias (1d, 1w, 1M)',
      });
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('un ETF irlandés sí tiene el análisis diario', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/instruments/CSPX.L/technical?interval=1d')
        .expect(200);
    });

    it('sin velas responde 200 con available=false', async () => {
      findCandles.mockResolvedValue([]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/instruments/${freshSymbol()}/technical?interval=1h`)
        .expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=30');
      expect(response.body).toMatchObject({
        available: false,
        summary: null,
        movingAverages: [],
        oscillators: [],
        pivots: [],
        asOf: null,
        price: null,
        candles: 0,
      });
    });

    it('la segunda petición idéntica sale de la caché', async () => {
      const symbol = freshSymbol();

      await request(app.getHttpServer()).get(`/api/v1/instruments/${symbol}/technical`).expect(200);
      await request(app.getHttpServer()).get(`/api/v1/instruments/${symbol}/technical`).expect(200);

      expect(findCandles).toHaveBeenCalledTimes(1);
    });
  });

  describe('GET /api/v1/instruments/:symbol/technical/summary', () => {
    it('responde con las 8 temporalidades y Cache-Control: public, max-age=30', async () => {
      const symbol = freshSymbol();

      const response = await request(app.getHttpServer())
        .get(`/api/v1/instruments/${symbol}/technical/summary`)
        .expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=30');
      const body = response.body as TechnicalSummaryResponse;
      expect(body.symbol).toBe(symbol);
      expect(body.items.map((item) => item.interval)).toEqual([...TECHNICAL_TIMEFRAMES]);
      expect(body.items.every((item) => item.available && item.overall !== null)).toBe(true);
    });

    it('un ETF irlandés: las intradía salen sin disponibilidad y no se consultan', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/CSPX.L/technical/summary')
        .expect(200);

      const body = response.body as TechnicalSummaryResponse;
      expect(body.items.map((item) => item.available)).toEqual([
        false,
        false,
        false,
        false,
        false,
        true,
        true,
        true,
      ]);
      // Solo se consultan velas diarias (el 1d ya estaba en la caché de una prueba anterior).
      expect(findCandles.mock.calls.length).toBeGreaterThan(0);
      expect(findCandles.mock.calls.every(([params]) => params.plan.source === 'candles_1d')).toBe(
        true,
      );
    });

    it('responde 404 si no existe y 400 con un símbolo inválido, sin Cache-Control', async () => {
      const notFound = await request(app.getHttpServer())
        .get('/api/v1/instruments/NOPE/technical/summary')
        .expect(404);
      const invalid = await request(app.getHttpServer())
        .get('/api/v1/instruments/A%24/technical/summary')
        .expect(400);

      expect(notFound.headers['cache-control']).toBeUndefined();
      expect(invalid.headers['cache-control']).toBeUndefined();
    });

    it('no confunde "summary" con otra ruta ni con un símbolo', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/AAPL/technical/otra').expect(404);
    });
  });
});
