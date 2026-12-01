import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ApiErrorBody, MarketOverview } from '@invertir/shared';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { CLOCK } from '../src/common/clock';
import { MarketsRepository } from '../src/markets/markets.repository';
import type { OverviewRow } from '../src/markets/markets.types';
import { PrismaService } from '../src/prisma/prisma.service';
import { withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP de la portada de mercados con el repositorio simulado (sin base de datos). */

const row = (
  symbol: string,
  type: 'stock' | 'etf' | 'forex' | 'crypto',
  changePercent: number,
): OverviewRow => ({
  instrument: { symbol, name: `${symbol} Inc.`, exchange: 'NASDAQ', type, currency: 'USD' },
  quote: {
    price: 100,
    change: changePercent,
    changePercent,
    volume: 1000,
    previousClose: 99,
    dayHigh: 101,
    dayLow: 98,
    quotedAt: new Date('2026-12-01T14:59:00.000Z'),
  },
  closes: [98, 99, 100],
});

describe('GET /api/v1/markets/overview (HTTP, repositorio simulado)', () => {
  let app: INestApplication;
  const listTracked = vi.fn<MarketsRepository['listTracked']>();

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(MarketsRepository)
        .useValue({ listTracked })
        .overrideProvider(CLOCK)
        .useValue(() => new Date('2026-12-01T15:00:00.000Z')),
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    listTracked.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('responde con la portada y Cache-Control: public, max-age=15', async () => {
    listTracked.mockResolvedValue([
      row('SPY', 'etf', 0.8),
      row('AAPL', 'stock', -1.5),
      row('EUR/USD', 'forex', 0.1),
    ]);

    const response = await request(app.getHttpServer()).get('/api/v1/markets/overview').expect(200);

    expect(response.headers['cache-control']).toBe('public, max-age=15');
    const body = response.body as MarketOverview;
    expect(body.generatedAt).toBe('2026-12-01T15:00:00.000Z');
    expect(body.sections.map((section) => section.id)).toEqual(['indices', 'stocks', 'forex']);
    expect(body.sections[0]?.items[0]).toMatchObject({
      label: 'S&P 500',
      sparkline: [98, 99, 100],
      intraday: true,
      quote: { symbol: 'SPY', changePercent: 0.8, updatedAt: '2026-12-01T14:59:00.000Z' },
    });
    expect(body.movers.gainers.map((item) => item.instrument.symbol)).toEqual(['SPY']);
    expect(body.movers.losers.map((item) => item.instrument.symbol)).toEqual(['AAPL']);
  });

  it('sin seguidos responde 200 con una portada vacía', async () => {
    listTracked.mockResolvedValue([]);

    const response = await request(app.getHttpServer()).get('/api/v1/markets/overview').expect(200);

    expect(response.body).toEqual({
      sections: [],
      movers: { gainers: [], losers: [], mostActive: [] },
      generatedAt: '2026-12-01T15:00:00.000Z',
    });
  });

  it('con la base de datos caída responde 503 y no cachea el error', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    listTracked.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Can't reach database server", {
        code: 'P1001',
        clientVersion: '6.19.3',
      }),
    );

    const response = await request(app.getHttpServer()).get('/api/v1/markets/overview').expect(503);

    expect(response.body as ApiErrorBody).toEqual({
      statusCode: 503,
      message: 'La base de datos no está disponible',
      error: 'Service Unavailable',
    });
    expect(response.headers['cache-control']).toBeUndefined();
  });

  it('la ruta no tiene parámetros: los de la consulta se ignoran', async () => {
    listTracked.mockResolvedValue([]);

    await request(app.getHttpServer()).get('/api/v1/markets/overview?foo=1').expect(200);
  });
});
