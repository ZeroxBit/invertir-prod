import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  MOVERS_LIMIT,
  SPARKLINE_SESSIONS,
  type MarketOverview,
  type OverviewItem,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { CLOCK } from '../../src/common/clock';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  BTC_1D,
  CSPX_1D,
  NOW,
  NVDA_1D,
  QQQ_1D,
  QUOTED_AT,
  QUOTES,
  SPY_1D,
  assertTestDatabase,
  seedDatabase,
} from './seed';

const symbols = (items: readonly OverviewItem[]): string[] =>
  items.map((item) => item.instrument.symbol);

describe('GET /markets/overview (integración: API real + PostgreSQL + TimescaleDB)', () => {
  let app: INestApplication;
  let overview: MarketOverview;
  const section = (id: string) => overview.sections.find((candidate) => candidate.id === id);
  const itemOf = (symbol: string): OverviewItem => {
    const item = overview.sections
      .flatMap((candidate) => candidate.items)
      .find((candidate) => candidate.instrument.symbol === symbol);
    if (!item) throw new Error(`${symbol} no está en la portada`);
    return item;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLOCK)
      .useValue(() => NOW)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();

    const prisma = app.get(PrismaService);
    await assertTestDatabase(prisma);
    await seedDatabase(prisma);

    const response = await request(app.getHttpServer()).get('/api/v1/markets/overview').expect(200);
    expect(response.headers['cache-control']).toBe('public, max-age=15');
    overview = response.body as MarketOverview;
  });

  afterAll(async () => {
    await app.close();
  });

  it('responde con la cabecera de caché pública de 15 segundos y la hora de generación', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/markets/overview').expect(200);

    expect(response.headers['cache-control']).toBe('public, max-age=15');
    expect((response.body as MarketOverview).generatedAt).toBe(NOW.toISOString());
  });

  it('las secciones salen en su orden, con título en español, y se omiten las vacías', () => {
    expect(overview.sections.map((candidate) => [candidate.id, candidate.title])).toEqual([
      ['indices', 'Índices (vía ETF)'],
      ['stocks', 'Acciones'],
      ['etfs', 'ETF de EE.UU.'],
      ['irish-etfs', 'ETF irlandeses (UCITS)'],
      ['forex', 'Divisas'],
      ['crypto', 'Criptomonedas'],
    ]);
  });

  it('indices: los ETF de índices que se siguen, en el orden de INDEX_PROXIES, con el nombre del índice', () => {
    // DIA existe pero no se sigue; IWM no existe.
    expect(symbols(section('indices')?.items ?? [])).toEqual(['SPY', 'QQQ']);
    expect(section('indices')?.items.map((item) => item.label)).toEqual(['S&P 500', 'Nasdaq 100']);
  });

  it('stocks, etfs, irish-etfs, forex y crypto: solo seguidos y activos, por símbolo, con label = símbolo', () => {
    expect(symbols(section('stocks')?.items ?? [])).toEqual([
      'AMZN',
      'MSFT',
      'NVDA',
      'QZXLONGSYMBOLXXXX',
      'TSLA',
      'VDGM',
    ]);
    expect(symbols(section('etfs')?.items ?? [])).toEqual(['XLK']);
    expect(symbols(section('irish-etfs')?.items ?? [])).toEqual(['CSPX.L', 'VUAA.L']);
    expect(symbols(section('forex')?.items ?? [])).toEqual(['EUR/USD']);
    expect(symbols(section('crypto')?.items ?? [])).toEqual(['BTC/USD']);
    for (const id of ['stocks', 'etfs', 'irish-etfs', 'forex', 'crypto']) {
      for (const item of section(id)?.items ?? []) {
        expect(item.label).toBe(item.instrument.symbol);
      }
    }
  });

  it('un seguido con cotización de un no seguido (AAPL, DIA) o de uno dado de baja (OLDA) no aparece', () => {
    const everything = overview.sections.flatMap((candidate) => symbols(candidate.items));

    expect(everything).not.toContain('AAPL');
    expect(everything).not.toContain('DIA');
    expect(everything).not.toContain('OLDA');
    expect(everything).not.toContain('SXR8.DE');
    expect(everything).not.toContain('VOO');
  });

  it('cada instrumento aparece en una sola sección', () => {
    const everything = overview.sections.flatMap((candidate) => symbols(candidate.items));

    expect(new Set(everything).size).toBe(everything.length);
  });

  it('la cotización de cada elemento tiene el formato de Quote, o null si no hay', () => {
    expect(itemOf('SPY').quote).toEqual({
      symbol: 'SPY',
      ...QUOTES.SPY,
      updatedAt: QUOTED_AT.toISOString(),
    });
    expect(itemOf('EUR/USD').quote).toMatchObject({ symbol: 'EUR/USD', price: 1.0842 });
    expect(itemOf('AMZN').quote).toBeNull();
    expect(itemOf('VUAA.L').quote).toBeNull();
  });

  it('intraday es false solo para los ETF irlandeses', () => {
    expect(itemOf('CSPX.L').intraday).toBe(false);
    expect(itemOf('VUAA.L').intraday).toBe(false);
    expect(itemOf('SPY').intraday).toBe(true);
    expect(itemOf('EUR/USD').intraday).toBe(true);
    expect(itemOf('BTC/USD').intraday).toBe(true);
  });

  describe('sparkline', () => {
    it(`con más de ${SPARKLINE_SESSIONS} velas diarias son las ${SPARKLINE_SESSIONS} últimas, de antiguo a reciente`, () => {
      expect(SPY_1D.length).toBeGreaterThan(SPARKLINE_SESSIONS);

      const { sparkline } = itemOf('SPY');

      expect(sparkline).toHaveLength(SPARKLINE_SESSIONS);
      expect(sparkline).toEqual(SPY_1D.slice(-SPARKLINE_SESSIONS).map((candle) => candle.close));
    });

    it('con menos velas devuelve las que haya, también ascendentes', () => {
      expect(itemOf('QQQ').sparkline).toEqual(QQQ_1D.map((candle) => candle.close));
      expect(itemOf('NVDA').sparkline).toEqual(NVDA_1D.map((candle) => candle.close));
      expect(itemOf('NVDA').sparkline).toHaveLength(5);
    });

    it('las velas de hace más de un año no se mezclan con las recientes de SPY', () => {
      // La vela de 2025 cerró en 410: no puede estar en la minigráfica.
      expect(itemOf('SPY').sparkline).not.toContain(410);
    });

    it('sin velas diarias es una lista vacía', () => {
      expect(itemOf('MSFT').sparkline).toEqual([]);
      expect(itemOf('EUR/USD').sparkline).toEqual([]);
    });

    it('los ETF irlandeses y la cripto también tienen minigráfica', () => {
      expect(itemOf('CSPX.L').sparkline).toEqual(
        CSPX_1D.slice(-SPARKLINE_SESSIONS).map((candle) => candle.close),
      );
      expect(itemOf('BTC/USD').sparkline).toEqual(
        BTC_1D.slice(-SPARKLINE_SESSIONS).map((candle) => candle.close),
      );
    });

    it(`ninguna tiene más de ${SPARKLINE_SESSIONS} puntos`, () => {
      for (const candidate of overview.sections) {
        for (const item of candidate.items) {
          expect(item.sparkline.length).toBeLessThanOrEqual(SPARKLINE_SESSIONS);
        }
      }
    });
  });

  describe('movers', () => {
    it('gainers: variación positiva, de mayor a menor', () => {
      expect(symbols(overview.movers.gainers)).toEqual(['SPY', 'MSFT', 'XLK']);
    });

    it('losers: variación negativa, de la mayor caída a la menor', () => {
      expect(symbols(overview.movers.losers)).toEqual(['NVDA', 'QQQ']);
    });

    it(`mostActive: volumen mayor que 0, de mayor a menor y como mucho ${MOVERS_LIMIT}`, () => {
      // XLK (5 M) es el sexto y se queda fuera.
      expect(symbols(overview.movers.mostActive)).toEqual(['SPY', 'NVDA', 'QQQ', 'TSLA', 'MSFT']);
      expect(overview.movers.mostActive).toHaveLength(MOVERS_LIMIT);
    });

    it('una variación exactamente 0 (TSLA) no sale ni en gainers ni en losers', () => {
      expect(symbols(overview.movers.gainers)).not.toContain('TSLA');
      expect(symbols(overview.movers.losers)).not.toContain('TSLA');
    });

    it('no incluyen ETF irlandeses, divisas ni cripto, por muy alta que sea su variación o su volumen', () => {
      const all = [
        ...overview.movers.gainers,
        ...overview.movers.losers,
        ...overview.movers.mostActive,
      ].map((item) => item.instrument.symbol);

      for (const excluded of ['CSPX.L', 'VUAA.L', 'EUR/USD', 'BTC/USD', 'AAPL', 'DIA', 'OLDA']) {
        expect(all).not.toContain(excluded);
      }
    });

    it('cada elemento es el mismo OverviewItem de la portada: con label, cotización y sparkline', () => {
      const [spy] = overview.movers.gainers;

      expect(spy).toEqual(itemOf('SPY'));
      expect(spy).toMatchObject({ label: 'S&P 500' });
      expect(spy?.sparkline).toHaveLength(SPARKLINE_SESSIONS);
      expect(overview.movers.losers[1]).toEqual(itemOf('QQQ'));
    });
  });
});
