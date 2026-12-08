import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { FundamentalRatios, FundamentalsOverview, HealthStatus } from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { CLOCK } from '../../src/common/clock';
import {
  MARKET_DATA_KIND_SETTING,
  MARKET_DATA_KIND_TTL_MS,
} from '../../src/market-data/market-data-kind.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  AAPL_MARKET_CAP,
  AAPL_NORMALIZED,
  AAPL_SHARES,
  baselineStatuses,
  writeStatuses,
} from './fundamentals-seed';
import { NOW, QUOTED_AT, QUOTES, assertTestDatabase, seedDatabase } from './seed';

const DAY = 24 * 60 * 60_000;

/** Precio implícito del perfil de AAPL (capitalización / acciones), distinto del de la cotización. */
const PROFILE_PRICE = AAPL_MARKET_CAP / AAPL_SHARES;
const QUOTE_PRICE = QUOTES.AAPL.price;

/**
 * `app_settings.market_data_kind` en la API real: con datos simulados los ratios no usan la
 * cotización, y `/health` informa del tipo. Archivo aparte porque la API recuerda el valor unos
 * segundos y aquí se controla el reloj para vaciar esa caché entre pruebas.
 */
describe('Tipo de datos de las cotizaciones (integración: API real + PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  let clock = NOW;
  let aaplId: number;

  const setKind = async (value: string | null): Promise<void> => {
    if (value === null) {
      await prisma.appSetting.deleteMany({ where: { key: MARKET_DATA_KIND_SETTING } });
      return;
    }
    await prisma.appSetting.upsert({
      where: { key: MARKET_DATA_KIND_SETTING },
      create: { key: MARKET_DATA_KIND_SETTING, value },
      update: { value },
    });
  };
  /** Cuándo cargó el worker el perfil de AAPL (la fecha de su precio implícito). */
  const setProfileFetchedAt = (date: Date) =>
    prisma.fundamentalsStatus.update({
      where: { instrumentId: aaplId },
      data: { finnhubFetchedAt: date },
    });
  /** Deja pasar el plazo de la caché del tipo de datos: la siguiente petición lo lee de la BD. */
  const expireCache = () => {
    clock = new Date(clock.getTime() + MARKET_DATA_KIND_TTL_MS + 1);
  };
  const ratios = async (): Promise<FundamentalRatios> => {
    const response = await request(baseUrl)
      .get('/api/v1/instruments/AAPL/fundamentals')
      .expect(200);
    const body = response.body as FundamentalsOverview;
    if (body.ratios === null) throw new Error('AAPL debería tener ratios');
    return body.ratios;
  };
  const health = async (): Promise<HealthStatus> =>
    (await request(baseUrl).get('/health').expect(200)).body as HealthStatus;
  const ttmEps = AAPL_NORMALIZED.quarter
    .slice(0, 4)
    .reduce((total, row) => total + (row.income.epsDiluted ?? 0), 0);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLOCK)
      .useValue(() => clock)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.listen(0);
    baseUrl = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;

    prisma = app.get(PrismaService);
    await assertTestDatabase(prisma);
    await seedDatabase(prisma);
    const ids = new Map(
      (await prisma.instrument.findMany({ select: { id: true, symbol: true } })).map((r) => [
        r.symbol,
        r.id,
      ]),
    );
    const idOf = (symbol: string): number => {
      const id = ids.get(symbol);
      if (id === undefined) throw new Error(`Falta ${symbol}`);
      return id;
    };
    aaplId = idOf('AAPL');
    await prisma.fundamentalsStatus.deleteMany();
    await writeStatuses(prisma, idOf, baselineStatuses(NOW));
  });

  afterAll(async () => {
    await prisma.appSetting.deleteMany({ where: { key: MARKET_DATA_KIND_SETTING } });
    await prisma.fundamentalsStatus.deleteMany();
    await app.close();
  });

  beforeEach(async () => {
    expireCache();
    await setKind(null);
    // El perfil se cargó antes que la cotización (la cotización es la más reciente).
    await setProfileFetchedAt(new Date(QUOTED_AT.getTime() - DAY));
  });

  it('el precio de la cotización y el del perfil son distintos (si no, estas pruebas no probarían nada)', () => {
    expect(Math.abs(PROFILE_PRICE - QUOTE_PRICE)).toBeGreaterThan(1);
    expect(ttmEps).toBeGreaterThan(0);
  });

  describe('GET /fundamentals: precio de los ratios', () => {
    it('market_data_kind = mock: AAPL usa el precio del perfil, no la cotización simulada', async () => {
      await setKind('mock');

      const result = await ratios();

      expect(result).toMatchObject({
        priceSource: 'profile',
        price: PROFILE_PRICE,
        asOf: new Date(QUOTED_AT.getTime() - DAY).toISOString(),
      });
      expect(result.pe).toBeCloseTo(PROFILE_PRICE / ttmEps, 6);
    });

    it('market_data_kind = real: AAPL usa la cotización (más reciente que el perfil), y el P/E es otro', async () => {
      await setKind('mock');
      const mock = await ratios();
      expireCache();
      await setKind('real');

      const real = await ratios();

      expect(real).toMatchObject({
        priceSource: 'quote',
        price: QUOTE_PRICE,
        asOf: QUOTED_AT.toISOString(),
      });
      expect(real.pe).toBeCloseTo(QUOTE_PRICE / ttmEps, 6);
      expect(real.price).not.toBe(mock.price);
      expect(real.pe).not.toBeCloseTo(mock.pe ?? 0, 2);
    });

    it('sin valor en app_settings (BD nueva) cuenta como real', async () => {
      const result = await ratios();

      expect(result).toMatchObject({ priceSource: 'quote', price: QUOTE_PRICE });
    });

    it('un valor que no es mock ni real también cuenta como real', async () => {
      await setKind('otra-cosa');

      expect(await ratios()).toMatchObject({ priceSource: 'quote', price: QUOTE_PRICE });
    });

    it('datos reales con una cotización más vieja que el perfil: gana el perfil', async () => {
      await setKind('real');
      await setProfileFetchedAt(new Date(QUOTED_AT.getTime() + DAY));

      expect(await ratios()).toMatchObject({
        priceSource: 'profile',
        price: PROFILE_PRICE,
        asOf: new Date(QUOTED_AT.getTime() + DAY).toISOString(),
      });
    });

    it('datos simulados con el perfil más viejo que la cotización: sigue sin usar la cotización', async () => {
      await setKind('mock');
      await setProfileFetchedAt(new Date(QUOTED_AT.getTime() - 365 * DAY));

      expect(await ratios()).toMatchObject({ priceSource: 'profile', price: PROFILE_PRICE });
    });

    it('datos simulados y un perfil sin capitalización: ratios de precio null, los demás se calculan', async () => {
      await setKind('mock');
      const original = await prisma.companyProfile.findUniqueOrThrow({
        where: { instrumentId: aaplId },
        select: { marketCap: true },
      });
      await prisma.companyProfile.update({
        where: { instrumentId: aaplId },
        data: { marketCap: null },
      });
      try {
        const result = await ratios();

        expect(result).toMatchObject({ price: null, priceSource: null, asOf: null, pe: null });
        expect(result.ps).toBeNull();
        expect(result.netMargin).not.toBeNull();
      } finally {
        await prisma.companyProfile.update({
          where: { instrumentId: aaplId },
          data: { marketCap: original.marketCap },
        });
      }
    });

    it('recuerda el valor durante el plazo y lo relee al caducar', async () => {
      await setKind('mock');
      expect((await ratios()).priceSource).toBe('profile');

      await setKind('real');
      expect((await ratios()).priceSource).toBe('profile'); // aún se recuerda mock

      expireCache();
      expect((await ratios()).priceSource).toBe('quote');
    });
  });

  describe('GET /health: marketDataKind', () => {
    it.each(['mock', 'real'])('con %s en app_settings lo devuelve', async (kind) => {
      await setKind(kind);

      const body = await health();

      expect(body.marketDataKind).toBe(kind);
      expect(body.status).toBe('ok');
    });

    it('sin valor, o con uno desconocido, devuelve null', async () => {
      expect(await health()).toHaveProperty('marketDataKind', null);

      expireCache();
      await setKind('otra-cosa');
      expect(await health()).toHaveProperty('marketDataKind', null);
    });

    it('comparte la lectura con los ratios y recoge el cambio al caducar', async () => {
      await setKind('mock');
      expect((await health()).marketDataKind).toBe('mock');

      await setKind('real');
      expect((await health()).marketDataKind).toBe('mock');
      expireCache();
      expect((await health()).marketDataKind).toBe('real');
    });
  });
});
