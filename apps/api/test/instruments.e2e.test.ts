import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import type {
  ApiErrorBody,
  CandlesResponse,
  InstrumentDetail,
  Quote,
  SearchResponse,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { InstrumentsRepository } from '../src/instruments/instruments.repository';
import type { InstrumentRecord } from '../src/instruments/instruments.types';
import { PrismaService } from '../src/prisma/prisma.service';
import { withFakeRedis } from './helpers/fake-redis';

/**
 * Pruebas HTTP de los endpoints de instrumentos con el repositorio simulado (sin base de datos):
 * rutas, decodificación de parámetros, validación, errores y cabeceras de caché. El SQL real se
 * prueba en `test/integration`.
 */

const NO_STORE = 'no-store';

function record(overrides: Partial<InstrumentRecord> = {}): InstrumentRecord {
  return {
    id: 1,
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
    country: 'United States',
    sector: null,
    industry: null,
    isin: null,
    isTracked: true,
    quoteLatest: {
      price: 190.5,
      change: 1.5,
      changePercent: 0.79,
      volume: 52_000_000,
      previousClose: 189,
      dayHigh: 191.2,
      dayLow: 188.7,
      quotedAt: new Date('2026-03-02T21:00:00.000Z'),
    },
    ...overrides,
  };
}

const EUR_USD = record({
  id: 2,
  symbol: 'EUR/USD',
  name: 'Euro / US Dollar',
  exchange: 'FOREX',
  micCode: null,
  type: 'forex',
  country: null,
  quoteLatest: null,
});

const CSPX = record({
  id: 3,
  symbol: 'CSPX.L',
  name: 'iShares Core S&P 500 UCITS ETF',
  exchange: 'LSE',
  micCode: 'XLON',
  type: 'etf',
  quoteLatest: null,
});

describe('Instrumentos (HTTP, repositorio simulado)', () => {
  let app: INestApplication;
  const findBySymbol = vi.fn<InstrumentsRepository['findBySymbol']>();
  const search = vi.fn<InstrumentsRepository['search']>();
  const findCandles = vi.fn<InstrumentsRepository['findCandles']>();
  const findStats = vi.fn<InstrumentsRepository['findStats']>();

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(InstrumentsRepository)
        .useValue({ findBySymbol, search, findCandles, findStats }),
    ).compile();

    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    findBySymbol.mockReset();
    search.mockReset();
    findCandles.mockReset();
    findStats.mockReset();
    findStats.mockResolvedValue({ high: null, low: null, sessions: 0, averageVolume: null });
    findBySymbol.mockImplementation((symbol) =>
      Promise.resolve([record(), EUR_USD, CSPX].find((r) => r.symbol === symbol) ?? null),
    );
  });

  describe('GET /api/v1/instruments/search', () => {
    it('responde con los resultados y la caché pública de 5 minutos', async () => {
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

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/search?q=%20aapl%20')
        .expect(200);

      expect(search).toHaveBeenCalledWith('aapl', 10);
      expect(response.headers['cache-control']).toBe('public, max-age=300');
      expect((response.body as SearchResponse).results).toHaveLength(1);
    });

    it('no confunde "search" con un símbolo', async () => {
      search.mockResolvedValue([]);

      await request(app.getHttpServer()).get('/api/v1/instruments/search?q=a').expect(200);

      expect(findBySymbol).not.toHaveBeenCalled();
    });

    it('responde 400 en español sin q y no cachea el error', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/search')
        .expect(400);

      const body = response.body as ApiErrorBody;
      expect(body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: ['q es obligatorio y debe tener entre 1 y 50 caracteres'],
      });
      expect(response.headers['cache-control']).toBeUndefined();
      expect(search).not.toHaveBeenCalled();
    });

    it('responde 400 con un limit fuera de rango', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/search?q=a&limit=51')
        .expect(400);

      expect((response.body as ApiErrorBody).message).toEqual([
        'limit debe ser un número entero entre 1 y 50',
      ]);
    });

    it('responde 400 en español con un parámetro desconocido', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/search?q=a&foo=1')
        .expect(400);

      expect((response.body as ApiErrorBody).message).toEqual([
        'El parámetro "foo" no es válido para este endpoint',
      ]);
    });

    it('trata % y _ como texto literal y los pasa tal cual al repositorio', async () => {
      search.mockResolvedValue([]);

      await request(app.getHttpServer()).get('/api/v1/instruments/search?q=%25_').expect(200);

      expect(search).toHaveBeenCalledWith('%_', 10);
    });
  });

  describe('GET /api/v1/instruments/:symbol', () => {
    it('responde con la ficha, la cotización, intraday y Cache-Control: no-store', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/AAPL')
        .expect(200);

      const body = response.body as InstrumentDetail;
      expect(response.headers['cache-control']).toBe(NO_STORE);
      expect(body).toMatchObject({
        symbol: 'AAPL',
        name: 'Apple Inc.',
        micCode: 'XNGS',
        intraday: true,
        quote: { symbol: 'AAPL', price: 190.5, updatedAt: '2026-03-02T21:00:00.000Z' },
      });
    });

    it('incluye tracked y las estadísticas de las velas diarias', async () => {
      findStats.mockResolvedValue({ high: 199.6, low: 124.2, sessions: 251, averageVolume: 6.1e7 });

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/AAPL')
        .expect(200);

      expect(response.body as InstrumentDetail).toMatchObject({
        tracked: true,
        stats: {
          fiftyTwoWeekHigh: 199.6,
          fiftyTwoWeekLow: 124.2,
          averageVolume30d: 6.1e7,
          sessions: 251,
        },
      });
    });

    it('stats es null si el instrumento no tiene velas diarias', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/CSPX.L')
        .expect(200);

      expect(response.body).toMatchObject({ stats: null });
    });

    it('normaliza el símbolo (minúsculas y espacios)', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/%20aapl%20').expect(200);

      expect(findBySymbol).toHaveBeenCalledWith('AAPL');
    });

    it('acepta símbolos con punto (BRK.B)', async () => {
      findBySymbol.mockResolvedValue(record({ symbol: 'BRK.B' }));

      await request(app.getHttpServer()).get('/api/v1/instruments/brk.b').expect(200);

      expect(findBySymbol).toHaveBeenCalledWith('BRK.B');
    });

    it('Express 5 decodifica EUR%2FUSD como EUR/USD en :symbol', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/EUR%2FUSD')
        .expect(200);

      expect(findBySymbol).toHaveBeenCalledWith('EUR/USD');
      expect(response.body).toMatchObject({ symbol: 'EUR/USD', type: 'forex', quote: null });
    });

    it('decodifica también la barra en minúsculas y con el código en minúsculas (eur%2fusd)', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/eur%2fusd').expect(200);

      expect(findBySymbol).toHaveBeenCalledWith('EUR/USD');
    });

    it('responde 400 en JSON si el porcentaje del símbolo está mal codificado', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/%E0%A4%A')
        .expect(400);

      expect(response.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
      expect(findBySymbol).not.toHaveBeenCalled();
    });

    it('la barra SIN codificar parte la ruta: EUR/USD solo se pide como EUR%2FUSD', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/EUR/USD').expect(404);

      expect(findBySymbol).not.toHaveBeenCalled();
    });

    it('responde 400 con un símbolo inválido, sin consultar la BD', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/AA%24PL')
        .expect(400);

      expect(response.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
      expect((response.body as ApiErrorBody).message).toMatch(/^El símbolo no es válido/);
      expect(findBySymbol).not.toHaveBeenCalled();
    });

    it('responde 400 con un símbolo demasiado largo o con ..', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/instruments/${'A'.repeat(21)}`)
        .expect(400);
      await request(app.getHttpServer()).get('/api/v1/instruments/AA..PL').expect(400);
      expect(findBySymbol).not.toHaveBeenCalled();
    });

    it('responde 404 con la forma de error de Nest si no existe', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/NOPE')
        .expect(404);

      expect(response.body).toEqual({
        statusCode: 404,
        error: 'Not Found',
        message: 'No existe el instrumento NOPE',
      });
    });

    it('responde 200 con intraday false para un ETF irlandés', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/cspx.l')
        .expect(200);

      expect(response.body).toMatchObject({ symbol: 'CSPX.L', intraday: false, quote: null });
    });
  });

  describe('GET /api/v1/instruments/:symbol/quote', () => {
    it('responde con la cotización y Cache-Control: no-store', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/AAPL/quote')
        .expect(200);

      expect(response.headers['cache-control']).toBe(NO_STORE);
      expect(response.body as Quote).toEqual({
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

    it('responde 404 si el instrumento no tiene cotización', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/EUR%2FUSD/quote')
        .expect(404);

      expect(findBySymbol).toHaveBeenCalledWith('EUR/USD');
      expect((response.body as ApiErrorBody).message).toBe('Todavía no hay cotización de EUR/USD');
    });

    it('responde 404 si el instrumento no existe y 400 si el símbolo es inválido', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/NOPE/quote').expect(404);
      await request(app.getHttpServer()).get('/api/v1/instruments/A$/quote').expect(400);
    });
  });

  describe('GET /api/v1/instruments/:symbol/candles', () => {
    const CANDLES = [
      { time: 1772461800, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
      { time: 1772465400, open: 1.5, high: 3, low: 1, close: 2, volume: 20 },
    ];

    it('responde con las velas y Cache-Control: public, max-age=30', async () => {
      findCandles.mockResolvedValue(CANDLES);

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/AAPL/candles?interval=1h')
        .expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=30');
      expect(response.body as CandlesResponse).toEqual({
        symbol: 'AAPL',
        interval: '1h',
        candles: CANDLES,
      });
      expect(findCandles).toHaveBeenCalledWith(
        expect.objectContaining({ instrumentId: 1, limit: 500 }),
      );
    });

    it('pasa from, to y limit al repositorio', async () => {
      findCandles.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get(
          '/api/v1/instruments/AAPL/candles?interval=1d&from=2026-01-01&to=2026-03-02T21:00:00Z&limit=30',
        )
        .expect(200);

      expect(findCandles).toHaveBeenCalledWith(
        expect.objectContaining({
          from: new Date('2026-01-01T00:00:00.000Z'),
          to: new Date('2026-03-02T21:00:00.000Z'),
          limit: 30,
        }),
      );
    });

    it('Express 5 decodifica EUR%2FUSD también en /candles', async () => {
      findCandles.mockResolvedValue([]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/EUR%2FUSD/candles?interval=5m')
        .expect(200);

      expect(findBySymbol).toHaveBeenCalledWith('EUR/USD');
      expect(response.body).toMatchObject({ symbol: 'EUR/USD', interval: '5m' });
      expect(findCandles).toHaveBeenCalledWith(
        expect.objectContaining({
          instrumentId: 2,
          plan: expect.objectContaining({ timezone: 'UTC', width: '5 minutes' }),
        }),
      );
    });

    it.each([
      ['falta interval', '', /^interval es obligatorio/],
      ['interval desconocido', '?interval=2h', /^interval es obligatorio/],
      ['from inválido', '?interval=1m&from=ayer', /^from debe ser una fecha ISO 8601 válida/],
      ['to anterior a from', '?interval=1m&from=2026-03-03&to=2026-03-02', /^to no puede ser/],
      ['limit 0', '?interval=1m&limit=0', /^limit debe ser un número entero entre 1 y 5000/],
      ['limit 5001', '?interval=1m&limit=5001', /^limit debe ser un número entero entre 1 y 5000/],
    ])('responde 400 en español si %s, sin cachear el error', async (_name, query, expected) => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/instruments/AAPL/candles${query}`)
        .expect(400);

      const body = response.body as ApiErrorBody;
      expect(body.statusCode).toBe(400);
      expect(body.message).toEqual([expect.stringMatching(expected)]);
      expect(response.headers['cache-control']).toBeUndefined();
      expect(findCandles).not.toHaveBeenCalled();
    });

    it('responde 400 con el mensaje de solo velas diarias para un ETF irlandés', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/CSPX.L/candles?interval=1m')
        .expect(400);

      expect(response.body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Este instrumento solo tiene velas diarias (1d, 1w, 1M)',
      });
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('permite pedir velas diarias de un ETF irlandés', async () => {
      findCandles.mockResolvedValue(CANDLES);

      await request(app.getHttpServer())
        .get('/api/v1/instruments/CSPX.L/candles?interval=1d')
        .expect(200);
    });

    it('responde 404 si el instrumento no existe y no cachea el error', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/NOPE/candles?interval=1d')
        .expect(404);

      expect((response.body as ApiErrorBody).message).toBe('No existe el instrumento NOPE');
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('responde 400 con un símbolo inválido antes de validar el resto', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/instruments/A$/candles?interval=1d')
        .expect(400);
      expect(findBySymbol).not.toHaveBeenCalled();
    });
  });
  describe('errores de la base de datos', () => {
    beforeEach(() => {
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const SERVICE_UNAVAILABLE = {
      statusCode: 503,
      message: 'La base de datos no está disponible',
      error: 'Service Unavailable',
    };

    it('responde 503 si Prisma no alcanza la base de datos (P1001) en el detalle', async () => {
      findBySymbol.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Can't reach database server", {
          code: 'P1001',
          clientVersion: '6.19.3',
        }),
      );

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/AAPL')
        .expect(503);

      expect(response.body).toEqual(SERVICE_UNAVAILABLE);
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('responde 503 en la búsqueda si falla la inicialización de Prisma', async () => {
      search.mockRejectedValue(
        new Prisma.PrismaClientInitializationError(
          "Can't reach database server",
          '6.19.3',
          'P1001',
        ),
      );

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/search?q=aapl')
        .expect(503);

      expect(response.body).toEqual(SERVICE_UNAVAILABLE);
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('responde 503 en las velas si se agota el pool de conexiones (P2024)', async () => {
      findCandles.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Timed out fetching a new connection', {
          code: 'P2024',
          clientVersion: '6.19.3',
        }),
      );

      await request(app.getHttpServer())
        .get('/api/v1/instruments/AAPL/candles?interval=1h')
        .expect(503);
    });

    it('responde 500 genérico, sin detalles internos, ante un error inesperado', async () => {
      findBySymbol.mockRejectedValue(new Error('relation "instruments" does not exist'));

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/AAPL/quote')
        .expect(500);

      expect(response.body).toEqual({
        statusCode: 500,
        message: 'Error interno del servidor',
        error: 'Internal Server Error',
      });
      expect(response.text).not.toContain('relation');
    });

    it('un fallo de consulta de Prisma que no es de conexión también es un 500 genérico', async () => {
      search.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Raw query failed', {
          code: 'P2010',
          clientVersion: '6.19.3',
        }),
      );

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/search?q=aapl')
        .expect(500);

      expect((response.body as ApiErrorBody).message).toBe('Error interno del servidor');
    });

    it('los errores propios (400 y 404) no cambian', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/A$').expect(400);
      findBySymbol.mockResolvedValue(null);
      await request(app.getHttpServer()).get('/api/v1/instruments/NOPE').expect(404);
    });
  });
});
