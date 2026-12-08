import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  FUNDAMENTALS_REQUEST_CHANNEL,
  type ApiErrorBody,
  type EarningsResponse,
  type FinancialsResponse,
  type FundamentalsOverview,
  type RatiosHistoryResponse,
  type RecommendationsResponse,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { CLOCK } from '../src/common/clock';
import { FundamentalsRepository } from '../src/fundamentals/fundamentals.repository';
import type {
  InstrumentLookup,
  StatementDbRow,
  StatusRow,
} from '../src/fundamentals/fundamentals.types';
import { MarketDataKindService } from '../src/market-data/market-data-kind.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createFakeRedis, withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP de los fundamentales con el repositorio y Redis simulados (sin BD ni Redis reales). */

const NOW = new Date('2026-12-07T12:00:00.000Z');

const instrument = (
  symbol: string,
  type: InstrumentLookup['type'] = 'stock',
): InstrumentLookup => ({
  id: 1,
  symbol,
  type,
  currency: 'USD',
});

const readyStatus = (overrides: Partial<StatusRow> = {}): StatusRow => ({
  status: 'ready',
  message: null,
  requestedAt: null,
  secFetchedAt: new Date('2026-12-05T00:00:00.000Z'),
  finnhubFetchedAt: new Date('2026-12-05T00:00:00.000Z'),
  updatedAt: new Date('2026-12-05T00:00:00.000Z'),
  ...overrides,
});

const statement = (periodEnd: string): StatementDbRow => ({
  periodType: 'annual',
  periodEnd: new Date(`${periodEnd}T00:00:00.000Z`),
  fiscalYear: Number(periodEnd.slice(0, 4)),
  fiscalPeriod: 'FY',
  form: '10-K',
  filedAt: null,
  derived: false,
  data: { income: { revenue: 10e9, grossProfit: 6e9 }, balance: { equity: 25e9 }, cashflow: {} },
});

describe('Fundamentales (HTTP, repositorio y Redis simulados)', () => {
  let app: INestApplication;
  const redis = createFakeRedis();
  const findInstrument = vi.fn<FundamentalsRepository['findInstrument']>();
  const findStatus = vi.fn<FundamentalsRepository['findStatus']>();
  const findProfile = vi.fn<FundamentalsRepository['findProfile']>();
  const findQuote = vi.fn<FundamentalsRepository['findQuote']>();
  const findStatements = vi.fn<FundamentalsRepository['findStatements']>();
  const findEarnings = vi.fn<FundamentalsRepository['findEarnings']>();
  const findRecommendations = vi.fn<FundamentalsRepository['findRecommendations']>();
  const recordRequest = vi.fn<FundamentalsRepository['recordRequest']>();
  const readKind = vi.fn<MarketDataKindService['read']>();

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(FundamentalsRepository)
        .useValue({
          findInstrument,
          findStatus,
          findProfile,
          findQuote,
          findStatements,
          findEarnings,
          findRecommendations,
          recordRequest,
        })
        .overrideProvider(MarketDataKindService)
        .useValue({ read: readKind })
        .overrideProvider(CLOCK)
        .useValue(() => NOW),
      redis,
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    for (const mock of [
      findInstrument,
      findStatus,
      findProfile,
      findQuote,
      findStatements,
      findEarnings,
      findRecommendations,
      recordRequest,
    ]) {
      mock.mockReset();
    }
    readKind.mockReset().mockResolvedValue('real');
    redis.commands.status = 'ready';
    redis.commands.publish.mockReset().mockResolvedValue(1);
    findInstrument.mockImplementation((symbol) =>
      Promise.resolve(
        symbol === 'NOPE'
          ? null
          : symbol === 'SPY'
            ? instrument(symbol, 'etf')
            : symbol === 'EUR/USD'
              ? instrument(symbol, 'forex')
              : instrument(symbol),
      ),
    );
    findStatus.mockResolvedValue(readyStatus());
    findProfile.mockResolvedValue(null);
    findQuote.mockResolvedValue(null);
    findStatements.mockResolvedValue([]);
    findEarnings.mockResolvedValue([]);
    findRecommendations.mockResolvedValue([]);
    recordRequest.mockResolvedValue(true);
  });

  describe('GET /api/v1/instruments/:symbol/fundamentals', () => {
    it('responde con no-store y, con datos recientes, no pide nada', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/fundamentals')
        .expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body as FundamentalsOverview).toMatchObject({
        symbol: 'KO',
        status: 'ready',
        profile: null,
        ratios: null,
        updatedAt: '2026-12-05T00:00:00.000Z',
      });
      expect(recordRequest).not.toHaveBeenCalled();
      expect(redis.commands.publish).not.toHaveBeenCalled();
    });

    it('sin fila: la crea, avisa por Redis (missing) y responde pending', async () => {
      findStatus
        .mockResolvedValueOnce(null)
        .mockResolvedValue(
          readyStatus({ status: 'pending', secFetchedAt: null, finnhubFetchedAt: null }),
        );

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/fundamentals')
        .expect(200);

      expect((response.body as FundamentalsOverview).status).toBe('pending');
      expect(recordRequest).toHaveBeenCalledTimes(1);
      expect(redis.commands.publish).toHaveBeenCalledWith(
        FUNDAMENTALS_REQUEST_CHANNEL,
        JSON.stringify({ symbol: 'KO', reason: 'missing', at: '2026-12-07T12:00:00.000Z' }),
      );
    });

    it('ready con datos de hace más de 7 días: avisa (stale) y sigue sirviendo los datos', async () => {
      findStatus.mockResolvedValue(
        readyStatus({ secFetchedAt: new Date('2026-11-20T00:00:00.000Z') }),
      );
      findStatements.mockResolvedValue([statement('2025-12-31')]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/fundamentals')
        .expect(200);

      const body = response.body as FundamentalsOverview;
      expect(body.status).toBe('ready');
      expect(body.ratios).not.toBeNull();
      expect(redis.commands.publish).toHaveBeenCalledWith(
        FUNDAMENTALS_REQUEST_CHANNEL,
        expect.stringContaining('"reason":"stale"'),
      );
    });

    describe('precio de los ratios según el tipo de datos', () => {
      const setup = (kind: 'mock' | 'real' | null) => {
        readKind.mockResolvedValue(kind);
        findStatements.mockResolvedValue([statement('2025-12-31')]);
        findProfile.mockResolvedValue({
          cik: '0000000001',
          legalName: 'Empresa de Prueba',
          sicCode: '3571',
          sicDescription: null,
          industry: null,
          fiscalYearEnd: null,
          stateOfIncorporation: null,
          website: null,
          ipoDate: null,
          sharesOutstanding: 1e9,
          marketCap: 450e9,
          beta: null,
        });
        // La cotización (7 dic, 11:00) es más nueva que la carga del perfil (5 dic).
        findQuote.mockResolvedValue({ price: 214.67, quotedAt: new Date('2026-12-07T11:00:00Z') });
      };

      it('con datos simulados responde con el precio del perfil y priceSource profile', async () => {
        setup('mock');

        const response = await request(app.getHttpServer())
          .get('/api/v1/instruments/KO/fundamentals')
          .expect(200);

        expect((response.body as FundamentalsOverview).ratios).toMatchObject({
          price: 450,
          priceSource: 'profile',
          asOf: '2026-12-05T00:00:00.000Z',
        });
      });

      it.each(['real', null] as const)(
        'con datos %s y una cotización más nueva, responde con la cotización',
        async (kind) => {
          setup(kind);

          const response = await request(app.getHttpServer())
            .get('/api/v1/instruments/KO/fundamentals')
            .expect(200);

          expect((response.body as FundamentalsOverview).ratios).toMatchObject({
            price: 214.67,
            priceSource: 'quote',
          });
        },
      );
    });

    it('con una solicitud pendiente de hace menos de 2 minutos no repite la escritura ni el aviso', async () => {
      findStatus.mockResolvedValue(
        readyStatus({
          status: 'pending',
          secFetchedAt: null,
          requestedAt: new Date('2026-12-07T11:59:30.000Z'),
        }),
      );

      await request(app.getHttpServer()).get('/api/v1/instruments/KO/fundamentals').expect(200);

      expect(recordRequest).not.toHaveBeenCalled();
      expect(redis.commands.publish).not.toHaveBeenCalled();
    });

    it('con Redis caído la solicitud se escribe igual y la respuesta es la misma', async () => {
      findStatus
        .mockResolvedValueOnce(null)
        .mockResolvedValue(
          readyStatus({ status: 'pending', secFetchedAt: null, finnhubFetchedAt: null }),
        );
      redis.commands.status = 'reconnecting';

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/fundamentals')
        .expect(200);

      expect((response.body as FundamentalsOverview).status).toBe('pending');
      expect(recordRequest).toHaveBeenCalledTimes(1);
      expect(redis.commands.publish).not.toHaveBeenCalled();
    });

    it('400 con el mensaje exacto para un ETF y para una divisa, sin pedir nada', async () => {
      for (const path of ['SPY', 'EUR%2FUSD']) {
        const response = await request(app.getHttpServer())
          .get(`/api/v1/instruments/${path}/fundamentals`)
          .expect(400);

        expect(response.body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Solo las acciones tienen datos fundamentales',
        });
        expect(response.headers['cache-control']).toBeUndefined();
      }
      expect(recordRequest).not.toHaveBeenCalled();
    });

    it('404 si no existe y 400 con un símbolo inválido', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/NOPE/fundamentals').expect(404);
      await request(app.getHttpServer()).get('/api/v1/instruments/A%24/fundamentals').expect(400);
      expect(findInstrument).toHaveBeenCalledTimes(1);
    });
  });

  describe('GET /api/v1/instruments/:symbol/financials', () => {
    it('anual por defecto con 10 periodos, Cache-Control: public, max-age=300 y la divisa', async () => {
      findStatements.mockResolvedValue([statement('2025-12-31')]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/financials')
        .expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=300');
      const body = response.body as FinancialsResponse;
      expect(body).toMatchObject({ symbol: 'KO', currency: 'USD', periodType: 'annual' });
      expect(body.rows[0]).toMatchObject({
        periodEnd: '2025-12-31',
        fiscalPeriod: 'FY',
        form: '10-K',
      });
      expect(body.rows[0]?.balance.shortTermDebt).toBeNull();
      expect(findStatements).toHaveBeenCalledWith(1, 'annual', 10);
    });

    it('trimestral por defecto con 12 periodos y respeta limit', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/financials?period=quarter')
        .expect(200);
      await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/financials?period=quarter&limit=24')
        .expect(200);

      expect(findStatements).toHaveBeenNthCalledWith(1, 1, 'quarter', 12);
      expect(findStatements).toHaveBeenNthCalledWith(2, 1, 'quarter', 24);
    });

    it('sin datos todavía responde 200 con la lista vacía', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/financials')
        .expect(200);

      expect((response.body as FinancialsResponse).rows).toEqual([]);
    });

    it.each([
      ['period inválido', '?period=mes', /period debe ser uno de: annual, quarter/],
      ['limit 0', '?limit=0', /limit debe ser un número entero entre 1 y 12/],
      ['limit 25', '?period=quarter&limit=25', /entre 1 y 12 \(años\) o 24 \(trimestres\)/],
      ['limit 13 en años', '?period=annual&limit=13', /entre 1 y 12 para los periodos anuales/],
      ['limit 25 en trimestres (por el servicio)', '?period=quarter&limit=30', /limit debe ser/],
    ])('400 en español con %s, sin cachear el error', async (_name, query, expected) => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/instruments/KO/financials${query}`)
        .expect(400);

      expect(JSON.stringify((response.body as ApiErrorBody).message)).toMatch(expected);
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('un limit de 13 años da 400 también por el máximo del periodo (no solo por el DTO)', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/financials?limit=13')
        .expect(400);
    });

    it('400 para un ETF y 404 si no existe; nunca pide la carga', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/SPY/financials').expect(400);
      await request(app.getHttpServer()).get('/api/v1/instruments/NOPE/financials').expect(404);
      expect(recordRequest).not.toHaveBeenCalled();
    });
  });

  describe('resto de endpoints de lectura', () => {
    it('GET ratios/history: public, max-age=300, anual por defecto y lista vacía sin datos', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/ratios/history')
        .expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=300');
      expect(response.body as RatiosHistoryResponse).toEqual({
        symbol: 'KO',
        periodType: 'annual',
        points: [],
      });
    });

    it('GET ratios/history?period=quarter', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/ratios/history?period=quarter')
        .expect(200);

      expect(findStatements).toHaveBeenCalledWith(1, 'quarter', 15);
    });

    it('GET ratios/history rechaza limit (no existe) y un period inválido', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/ratios/history?limit=5')
        .expect(400);
      await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/ratios/history?period=x')
        .expect(400);
    });

    it('GET earnings: public, max-age=300 y vacío sin datos', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/earnings')
        .expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=300');
      expect(response.body as EarningsResponse).toEqual({ symbol: 'KO', next: null, history: [] });
    });

    it('GET recommendations: public, max-age=300 y vacío sin datos', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/instruments/KO/recommendations')
        .expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=300');
      expect(response.body as RecommendationsResponse).toEqual({ symbol: 'KO', trends: [] });
    });

    it.each(['ratios/history', 'earnings', 'recommendations'])(
      '%s: 400 para un ETF, 404 si no existe, y no dispara la carga',
      async (path) => {
        await request(app.getHttpServer()).get(`/api/v1/instruments/SPY/${path}`).expect(400);
        await request(app.getHttpServer()).get(`/api/v1/instruments/NOPE/${path}`).expect(404);

        expect(recordRequest).not.toHaveBeenCalled();
        expect(redis.commands.publish).not.toHaveBeenCalled();
      },
    );

    it('las rutas nuevas no se confunden con las de velas, técnico o cotización', async () => {
      await request(app.getHttpServer()).get('/api/v1/instruments/KO/ratios').expect(404);
      await request(app.getHttpServer()).get('/api/v1/instruments/KO/ratios/otra').expect(404);
    });
  });
});
