import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  FUNDAMENTALS_REQUEST_CHANNEL,
  type ApiErrorBody,
  type EarningsResponse,
  type FinancialsResponse,
  type FundamentalsOverview,
  type FundamentalsRequest,
  type RatiosHistoryResponse,
  type RecommendationsResponse,
} from '@invertir/shared';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { CLOCK } from '../../src/common/clock';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  AAPL_BETA,
  AAPL_MARKET_CAP,
  AAPL_NORMALIZED,
  AAPL_SHARES,
  JPM_MARKET_CAP,
  JPM_NORMALIZED,
  JPM_SHARES,
  MSFT_NORMALIZED,
  WMT_NORMALIZED,
  baselineStatuses,
  writeStatuses,
} from './fundamentals-seed';
import { testChannel } from './harness';
import { NOW, QUOTED_AT, QUOTES, assertTestDatabase, seedDatabase } from './seed';
import { TEST_REDIS_DB, TEST_REDIS_URL } from './test-db';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Fundamentales (integración: API real + PostgreSQL + Redis)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  /** Reloj de la API: se puede adelantar para probar los plazos. */
  let clock = NOW;
  let redis: Redis;
  let subscriber: Redis;
  let requests: FundamentalsRequest[];
  let ids: Map<string, number>;

  const idOf = (symbol: string): number => {
    const id = ids.get(symbol);
    if (id === undefined) throw new Error(`Falta ${symbol}`);
    return id;
  };
  const http = (path: string) => request(baseUrl).get(`/api/v1/instruments/${path}`);
  const overview = async (symbol: string): Promise<FundamentalsOverview> =>
    (await http(`${encodeURIComponent(symbol)}/fundamentals`).expect(200))
      .body as FundamentalsOverview;
  const rowOf = (symbol: string) =>
    prisma.fundamentalsStatus.findUnique({ where: { instrumentId: idOf(symbol) } });
  const waitForRequests = async (count: number): Promise<FundamentalsRequest[]> => {
    const deadline = Date.now() + 3000;
    while (requests.length < count) {
      if (Date.now() > deadline)
        throw new Error(`Solo llegaron ${requests.length} de ${count} avisos`);
      await sleep(10);
    }
    return requests;
  };
  /** Espera lo bastante para dar por sentado que no llegará ningún aviso más. */
  const quiet = () => sleep(350);

  /** Deja `fundamentals_status` como la semilla: cuatro filas y las demás sin fila. */
  async function resetStatuses(): Promise<void> {
    await prisma.fundamentalsStatus.deleteMany();
    await writeStatuses(prisma, idOf, baselineStatuses(NOW));
  }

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
    ids = new Map(
      (await prisma.instrument.findMany({ select: { id: true, symbol: true } })).map((r) => [
        r.symbol,
        r.id,
      ]),
    );

    redis = new Redis(TEST_REDIS_URL);
    expect(redis.options.db).toBe(TEST_REDIS_DB); // solo se toca el índice 2
    await redis.flushdb();
    subscriber = new Redis(TEST_REDIS_URL);
    requests = [];
    subscriber.on('message', (channel, message) => {
      if (channel === testChannel(FUNDAMENTALS_REQUEST_CHANNEL))
        requests.push(JSON.parse(message) as FundamentalsRequest);
    });
    await subscriber.subscribe(testChannel(FUNDAMENTALS_REQUEST_CHANNEL));
  });

  afterAll(async () => {
    await prisma.fundamentalsStatus.deleteMany();
    await app.close();
    redis.disconnect();
    subscriber.disconnect();
  });

  beforeEach(async () => {
    clock = NOW;
    requests.length = 0;
    await resetStatuses();
  });

  describe('GET /fundamentals: datos', () => {
    it('AAPL: estado ready, no-store, perfil de la SEC y de Finnhub, y ninguna solicitud', async () => {
      const response = await http('AAPL/fundamentals').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const body = response.body as FundamentalsOverview;
      expect(body).toMatchObject({
        symbol: 'AAPL',
        status: 'ready',
        updatedAt: new Date(NOW.getTime() - DAY).toISOString(),
      });
      expect(body.profile).toMatchObject({
        cik: '0000320193',
        legalName: 'Apple Inc.',
        sicCode: '3571',
        industry: 'Technology',
        sharesOutstanding: AAPL_SHARES,
        marketCap: AAPL_MARKET_CAP,
        beta: AAPL_BETA,
        isFinancial: false,
      });
      expect(body).not.toHaveProperty('message');
      await quiet();
      expect(requests).toEqual([]);
      expect(await rowOf('AAPL')).toMatchObject({ requestedAt: null });
    });

    it('AAPL (datos reales, sin app_settings): con una cotización más nueva que el perfil, ratios con la cotización (fuente quote) y coherentes con los estados de la SEC', async () => {
      // La semilla carga el perfil un día antes de NOW, más tarde que la cotización: se retrasa la
      // carga del perfil para que la cotización sea la más reciente.
      await prisma.fundamentalsStatus.update({
        where: { instrumentId: idOf('AAPL') },
        data: { finnhubFetchedAt: new Date(QUOTED_AT.getTime() - DAY) },
      });
      const { ratios } = await overview('AAPL');
      const quarters = AAPL_NORMALIZED.quarter.slice(0, 4);
      const sum = (pick: (row: (typeof quarters)[number]) => number | null | undefined) =>
        quarters.reduce((total, row) => total + (pick(row) ?? 0), 0);
      const revenue = sum((row) => row.income.revenue);
      const netIncome = sum((row) => row.income.netIncome);
      const grossProfit = sum((row) => row.income.grossProfit);
      const eps = sum((row) => row.income.epsDiluted);
      const price = QUOTES.AAPL.price;

      expect(ratios).toMatchObject({
        priceSource: 'quote',
        price,
        asOf: QUOTED_AT.toISOString(),
        beta: AAPL_BETA,
      });
      expect(ratios?.pe).toBeCloseTo(price / eps, 6);
      expect(ratios?.ps).toBeCloseTo((price * AAPL_SHARES) / revenue, 6);
      expect(ratios?.netMargin).toBeCloseTo(netIncome / revenue, 8);
      expect(ratios?.grossMargin).toBeCloseTo(grossProfit / revenue, 8);
      expect(ratios?.pb).not.toBeNull();
      expect(ratios?.roe).not.toBeNull();
      expect(ratios?.currentRatio).not.toBeNull();
      // Los porcentajes son fracciones: un margen neto de 27 % es 0,27.
      expect(Math.abs(ratios?.netMargin ?? 99)).toBeLessThan(1);
    });

    it('AAPL (datos reales): si el perfil es más reciente que la cotización, el precio sale del perfil', async () => {
      // Como en la semilla: cotización del 9 de marzo y perfil cargado el 31.
      const { ratios } = await overview('AAPL');

      expect(ratios).toMatchObject({
        priceSource: 'profile',
        price: AAPL_MARKET_CAP / AAPL_SHARES,
        asOf: new Date(NOW.getTime() - DAY).toISOString(),
      });
      expect(ratios?.price).not.toBe(QUOTES.AAPL.price);
    });

    it('JPM (sin cotización): el precio sale del perfil (capitalización / acciones) con la fecha de Finnhub', async () => {
      const { ratios, profile } = await overview('JPM');

      expect(ratios).toMatchObject({
        priceSource: 'profile',
        price: JPM_MARKET_CAP / JPM_SHARES,
        asOf: new Date(NOW.getTime() - 2 * DAY).toISOString(),
      });
      expect(ratios?.pe).not.toBeNull();
      expect(profile).toMatchObject({ isFinancial: true });
      expect(JPM_NORMALIZED.annual.length).toBeGreaterThan(0);
    });

    it('JPM es una entidad financiera (SIC 6021): debtToEquity y evEbitda son null, los demás no', async () => {
      const { ratios, profile } = await overview('JPM');

      expect(profile?.sicCode).toBe('6021');
      expect(ratios?.debtToEquity).toBeNull();
      expect(ratios?.evEbitda).toBeNull();
      expect(ratios?.pb).not.toBeNull();
      expect(ratios?.roe).not.toBeNull();
      expect(ratios?.netMargin).not.toBeNull();
    });

    it('WMT (sin cotización ni capitalización en el perfil): sin precio, los ratios de precio son null y los demás se calculan', async () => {
      const { ratios } = await overview('WMT');

      expect(ratios).toMatchObject({ price: null, asOf: null, priceSource: null });
      for (const key of [
        'pe',
        'ps',
        'pb',
        'evEbitda',
        'freeCashFlowYield',
        'dividendYield',
      ] as const) {
        expect(ratios?.[key]).toBeNull();
      }
      // WMT no informa utilidad bruta, pero sí el costo de ventas: `@invertir/fundamentals` deduce
      // el margen bruto de ingresos - costo de ventas (TTM de los últimos 4 trimestres). Finnhub da
      // 24,9 %. Es un ratio sin precio, así que se calcula aunque no haya precio.
      const quarters = WMT_NORMALIZED.quarter.slice(0, 4);
      const sum = (pick: (row: (typeof quarters)[number]) => number | null | undefined) =>
        quarters.reduce((total, row) => total + (pick(row) ?? 0), 0);
      expect(quarters.every((row) => row.income.grossProfit == null)).toBe(true);
      expect(quarters.every((row) => typeof row.income.costOfRevenue === 'number')).toBe(true);
      const revenue = sum((row) => row.income.revenue);
      const costOfRevenue = sum((row) => row.income.costOfRevenue);
      expect(ratios?.grossMargin).toBeCloseTo((revenue - costOfRevenue) / revenue, 8);
      expect(ratios?.grossMargin).toBeGreaterThan(0.24);
      expect(ratios?.grossMargin).toBeLessThan(0.26);
      expect(ratios?.operatingMargin).not.toBeNull();
      expect(ratios?.netMargin).not.toBeNull();
      expect(ratios?.currentRatio).not.toBeNull();
      expect(ratios?.debtToEquity).not.toBeNull();
      expect(ratios?.roe).not.toBeNull();
      expect(ratios?.revenueGrowthYoY).not.toBeNull();
      expect(WMT_NORMALIZED.quarter.length).toBeGreaterThan(0);
    });

    it('una acción sin datos todavía tiene perfil y ratios en null', async () => {
      const body = await overview('NVDA');

      expect(body).toMatchObject({ symbol: 'NVDA', profile: null, ratios: null, updatedAt: null });
    });
  });

  describe('GET /fundamentals: solicitud de carga', () => {
    it('sin fila (NVDA): escribe la solicitud, avisa por Redis UNA vez y responde pending', async () => {
      const body = await overview('NVDA');

      expect(body.status).toBe('pending');
      const [received] = await waitForRequests(1);
      expect(received).toEqual({ symbol: 'NVDA', reason: 'missing', at: NOW.toISOString() });
      const row = await rowOf('NVDA');
      expect(row).toMatchObject({ status: 'pending', requestedAt: NOW, secFetchedAt: null });
      await quiet();
      expect(requests).toHaveLength(1);
    });

    it('10 GET SIMULTÁNEOS sin fila: una sola solicitud escrita y un solo aviso', async () => {
      const responses = await Promise.all(
        Array.from({ length: 10 }, () => http('NVDA/fundamentals')),
      );

      expect(responses.map((response) => response.status)).toEqual(Array(10).fill(200));
      await waitForRequests(1);
      await quiet();
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ symbol: 'NVDA', reason: 'missing' });
      expect(await prisma.fundamentalsStatus.count({ where: { instrumentId: idOf('NVDA') } })).toBe(
        1,
      );
      expect((await rowOf('NVDA'))?.requestedAt).toEqual(NOW);
    });

    it('10 GET SIMULTÁNEOS con datos viejos (MSFT): una sola solicitud (stale) y un solo aviso', async () => {
      await Promise.all(Array.from({ length: 10 }, () => http('MSFT/fundamentals')));

      await waitForRequests(1);
      await quiet();
      expect(requests).toEqual([{ symbol: 'MSFT', reason: 'stale', at: NOW.toISOString() }]);
    });

    it('stale sigue sirviendo los datos: estado ready, perfil y ratios de los estados guardados', async () => {
      const body = await overview('MSFT');

      expect(body.status).toBe('ready');
      expect(body.profile).toMatchObject({ legalName: 'Microsoft Corp' });
      expect(body.ratios).not.toBeNull();
      expect(body.ratios?.priceSource).toBe('quote'); // MSFT tiene cotización en la semilla
      expect(body.ratios?.pe).toBeCloseTo(QUOTES.MSFT.price / ttmEps(MSFT_NORMALIZED), 6);
      const row = await rowOf('MSFT');
      expect(row).toMatchObject({ status: 'ready', requestedAt: NOW });
    });

    it('con una solicitud pendiente de hace menos de 2 minutos no se repite ni la escritura ni el aviso', async () => {
      await overview('NVDA');
      await waitForRequests(1);
      requests.length = 0;
      const written = (await rowOf('NVDA'))?.requestedAt;

      clock = new Date(NOW.getTime() + 90 * 1000);
      await Promise.all(Array.from({ length: 5 }, () => http('NVDA/fundamentals')));
      await quiet();

      expect(requests).toEqual([]);
      expect((await rowOf('NVDA'))?.requestedAt).toEqual(written);
    });

    it('pasados 2 minutos sin que el worker la atienda, se vuelve a pedir', async () => {
      await overview('NVDA');
      await waitForRequests(1);
      requests.length = 0;

      clock = new Date(NOW.getTime() + 3 * MINUTE);
      await overview('NVDA');

      await waitForRequests(1);
      expect(requests[0]).toMatchObject({
        symbol: 'NVDA',
        reason: 'missing',
        at: clock.toISOString(),
      });
      expect((await rowOf('NVDA'))?.requestedAt).toEqual(clock);
    });

    it('si el worker ya la atendió (carga posterior a la solicitud) y los datos están frescos, no se pide', async () => {
      await overview('NVDA');
      await waitForRequests(1);
      requests.length = 0;
      await prisma.fundamentalsStatus.update({
        where: { instrumentId: idOf('NVDA') },
        data: { status: 'ready', secFetchedAt: new Date(NOW.getTime() + MINUTE) },
      });

      clock = new Date(NOW.getTime() + 10 * MINUTE);
      await overview('NVDA');
      await quiet();

      expect(requests).toEqual([]);
    });

    it('los demás endpoints NO disparan la carga', async () => {
      for (const path of [
        'NVDA/financials',
        'NVDA/ratios/history',
        'NVDA/earnings',
        'NVDA/recommendations',
      ]) {
        await http(path).expect(200);
      }
      await quiet();

      expect(requests).toEqual([]);
      expect(await rowOf('NVDA')).toBeNull();
    });

    describe('matriz de estados y antigüedades', () => {
      /** Crea una fila con el estado y las fechas indicados (relativas a NOW) en una acción de relleno. */
      async function seedState(
        symbol: string,
        seed: Parameters<typeof writeStatuses>[2][string],
      ): Promise<void> {
        await prisma.fundamentalsStatus.deleteMany({ where: { instrumentId: idOf(symbol) } });
        await writeStatuses(prisma, idOf, { [symbol]: seed });
      }
      const ago = (ms: number) => new Date(NOW.getTime() - ms);

      it.each([
        [
          'error de hace 30 min',
          { status: 'error', message: 'Fallo', updatedAt: ago(30 * MINUTE) },
          false,
        ],
        [
          'error de hace 2 h',
          { status: 'error', message: 'Fallo', updatedAt: ago(2 * HOUR) },
          true,
        ],
        [
          'unavailable de hace 10 días',
          { status: 'unavailable', message: 'IFRS', updatedAt: ago(10 * DAY) },
          false,
        ],
        [
          'unavailable de hace 31 días',
          { status: 'unavailable', message: 'IFRS', updatedAt: ago(31 * DAY) },
          true,
        ],
        ['loading', { status: 'loading' }, false],
        ['pending sin solicitud', { status: 'pending' }, true],
        [
          'pending con solicitud de hace 30 s',
          { status: 'pending', requestedAt: ago(30_000) },
          false,
        ],
        [
          'pending con solicitud de hace 5 min',
          { status: 'pending', requestedAt: ago(5 * MINUTE) },
          true,
        ],
        ['ready de hace 6 días', { status: 'ready', secFetchedAt: ago(6 * DAY) }, false],
        ['ready de hace 8 días', { status: 'ready', secFetchedAt: ago(8 * DAY) }, true],
      ] as const)('%s → pide: %s', async (_name, seed, expected) => {
        await seedState('FV01', seed);

        const body = await overview('FV01');
        await quiet();

        expect(requests).toHaveLength(expected ? 1 : 0);
        // El estado y el mensaje son los que escribió el worker: la API no los cambia.
        expect(body.status).toBe(seed.status);
        if ('message' in seed) expect(body.message).toBe(seed.message);
        if (expected) {
          expect(requests[0]?.symbol).toBe('FV01');
          expect(requests[0]?.reason).toBe(seed.status === 'ready' ? 'stale' : 'missing');
          expect((await rowOf('FV01'))?.requestedAt).toEqual(NOW);
        }
      });

      it('al pedir un error viejo, la API no toca updated_at (la antigüedad sigue siendo la del error)', async () => {
        const updatedAt = ago(5 * HOUR);
        await seedState('FV02', { status: 'error', message: 'Fallo', updatedAt });

        await overview('FV02');

        expect((await rowOf('FV02'))?.updatedAt).toEqual(updatedAt);
      });
    });
  });

  describe('errores de validación (en todos los endpoints)', () => {
    const endpoints = [
      'fundamentals',
      'financials',
      'ratios/history',
      'earnings',
      'recommendations',
    ];

    it.each(endpoints)(
      '%s: 400 para un ETF y para una divisa, y 404 si no existe',
      async (endpoint) => {
        for (const symbol of ['SPY', 'CSPX.L', 'EUR/USD', 'BTC/USD']) {
          const response = await http(`${encodeURIComponent(symbol)}/${endpoint}`).expect(400);

          expect(response.body).toEqual({
            statusCode: 400,
            error: 'Bad Request',
            message: 'Solo las acciones tienen datos fundamentales',
          });
        }
        const missing = await http(`NOPE/${endpoint}`).expect(404);
        expect((missing.body as ApiErrorBody).message).toBe('No existe el instrumento NOPE');
      },
    );

    it('un ETF o una divisa no crean ninguna solicitud', async () => {
      await http('SPY/fundamentals').expect(400);
      await http('EUR%2FUSD/fundamentals').expect(400);
      await quiet();

      expect(requests).toEqual([]);
      expect(await prisma.fundamentalsStatus.count({ where: { instrumentId: idOf('SPY') } })).toBe(
        0,
      );
    });

    it('400 con un símbolo inválido', async () => {
      await http('A%24/fundamentals').expect(400);
    });
  });

  describe('GET /financials', () => {
    it('anual por defecto: Cache-Control public, max-age=300, del más reciente al más antiguo, con todas las partidas', async () => {
      const response = await http('AAPL/financials').expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=300');
      const body = response.body as FinancialsResponse;
      expect(body).toMatchObject({ symbol: 'AAPL', currency: 'USD', periodType: 'annual' });
      expect(body.rows).toHaveLength(AAPL_NORMALIZED.annual.length); // 8: menos que el máximo por defecto
      const ends = body.rows.map((row) => row.periodEnd);
      expect(ends).toEqual([...ends].sort().reverse());
      expect(body.rows[0]).toMatchObject({
        periodType: 'annual',
        fiscalPeriod: 'FY',
        periodEnd: AAPL_NORMALIZED.annual[0]?.periodEnd,
        form: '10-K',
      });
      expect(body.rows[0]?.income.revenue).toBe(AAPL_NORMALIZED.annual[0]?.income.revenue);
      expect(body.rows[0]?.income.netIncome).toBe(AAPL_NORMALIZED.annual[0]?.income.netIncome);
      expect(body.rows[0]?.balance.equity).toBe(AAPL_NORMALIZED.annual[0]?.balance.equity);
      expect(Object.keys(body.rows[0]?.income ?? {}).length).toBe(13);
      expect(Object.keys(body.rows[0]?.balance ?? {}).length).toBe(15);
      expect(Object.keys(body.rows[0]?.cashflow ?? {}).length).toBe(9);
    });

    it('trimestral por defecto: 12 trimestres (de 29 guardados), con el T4 derivado marcado', async () => {
      const body = (await http('AAPL/financials?period=quarter').expect(200))
        .body as FinancialsResponse;

      expect(body.periodType).toBe('quarter');
      expect(body.rows).toHaveLength(12);
      expect(body.rows.map((row) => row.periodEnd)).toEqual(
        AAPL_NORMALIZED.quarter.slice(0, 12).map((row) => row.periodEnd),
      );
      const derived = body.rows.find((row) => row.fiscalPeriod === 'Q4');
      expect(derived?.derived).toBe(true);
    });

    it('limit: respeta el valor y el máximo es 12 años o 24 trimestres', async () => {
      const three = (await http('AAPL/financials?limit=3').expect(200)).body as FinancialsResponse;
      const max = (await http('AAPL/financials?period=quarter&limit=24').expect(200))
        .body as FinancialsResponse;

      expect(three.rows).toHaveLength(3);
      expect(max.rows).toHaveLength(24);
      await http('AAPL/financials?period=annual&limit=13').expect(400);
      await http('AAPL/financials?period=quarter&limit=25').expect(400);
      await http('AAPL/financials?limit=0').expect(400);
      await http('AAPL/financials?period=mes').expect(400);
    });

    it('una partida ausente en una fila antigua (sin shortTermDebt) sale como null', async () => {
      const body = (await http('AAPL/financials?limit=12').expect(200)).body as FinancialsResponse;
      const oldest = body.rows[body.rows.length - 1];

      expect(oldest?.periodEnd).toBe(
        AAPL_NORMALIZED.annual[AAPL_NORMALIZED.annual.length - 1]?.periodEnd,
      );
      expect(oldest?.balance.shortTermDebt).toBeNull();
      expect(oldest?.balance.longTermDebt).toBe(
        AAPL_NORMALIZED.annual[AAPL_NORMALIZED.annual.length - 1]?.balance.longTermDebt,
      );
      expect(oldest?.balance.totalAssets).not.toBeNull();
    });

    it('sin datos todavía responde 200 con las filas vacías', async () => {
      const body = (await http('NVDA/financials').expect(200)).body as FinancialsResponse;

      expect(body).toMatchObject({ symbol: 'NVDA', rows: [] });
    });
  });

  describe('GET /ratios/history', () => {
    const periodsOf = (body: RatiosHistoryResponse) => body.points.map((point) => point.periodEnd);

    it('anual: Cache-Control public, max-age=300, del más reciente al más antiguo y con los márgenes de cada año', async () => {
      const response = await http('AAPL/ratios/history').expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=300');
      const body = response.body as RatiosHistoryResponse;
      expect(body.periodType).toBe('annual');
      expect(periodsOf(body)).toEqual(AAPL_NORMALIZED.annual.map((row) => row.periodEnd));
      const [latest] = body.points;
      const row = AAPL_NORMALIZED.annual[0];
      expect(latest?.netMargin).toBeCloseTo(
        (row?.income.netIncome ?? 0) / (row?.income.revenue ?? 1),
        8,
      );
      expect(latest?.grossMargin).toBeCloseTo(
        (row?.income.grossProfit ?? 0) / (row?.income.revenue ?? 1),
        8,
      );
      expect(latest?.currentRatio).toBeCloseTo(
        (row?.balance.totalCurrentAssets ?? 0) / (row?.balance.totalCurrentLiabilities ?? 1),
        8,
      );
    });

    it('el ROE anual es utilidad neta / promedio del capital de ese año y el anterior', async () => {
      const body = (await http('AAPL/ratios/history').expect(200)).body as RatiosHistoryResponse;
      const [latest, previous] = AAPL_NORMALIZED.annual;
      const averageEquity = ((latest?.balance.equity ?? 0) + (previous?.balance.equity ?? 0)) / 2;

      // El ROE es null si el capital de alguno de los dos cierres no es positivo; el de AAPL lo es
      // (se comprueba para que el test no pueda dejar de probar el cálculo sin avisar).
      expect(latest?.balance.equity).toBeGreaterThan(0);
      expect(previous?.balance.equity).toBeGreaterThan(0);
      expect(body.points[0]?.roe).toBeCloseTo((latest?.income.netIncome ?? 0) / averageEquity, 8);
      expect(body.points[0]?.roa).not.toBeNull();
    });

    it('trimestral: 12 puntos, todos con ROE (se leen 3 trimestres más para promediar)', async () => {
      const body = (await http('AAPL/ratios/history?period=quarter').expect(200))
        .body as RatiosHistoryResponse;

      expect(body.periodType).toBe('quarter');
      expect(body.points).toHaveLength(12);
      expect(periodsOf(body)).toEqual(
        AAPL_NORMALIZED.quarter.slice(0, 12).map((row) => row.periodEnd),
      );
      expect(body.points.every((point) => point.roa !== null)).toBe(true);
    });

    it('en una entidad financiera, debtToEquity es null en todos los puntos', async () => {
      const body = (await http('JPM/ratios/history').expect(200)).body as RatiosHistoryResponse;

      expect(body.points.length).toBeGreaterThan(0);
      expect(body.points.every((point) => point.debtToEquity === null)).toBe(true);
      expect(body.points.every((point) => point.netMargin !== null)).toBe(true);
    });

    it('en una empresa normal, debtToEquity se calcula', async () => {
      const body = (await http('AAPL/ratios/history').expect(200)).body as RatiosHistoryResponse;

      expect(body.points[0]?.debtToEquity).not.toBeNull();
    });

    it('sin datos: lista vacía; con parámetros inválidos, 400', async () => {
      expect(
        ((await http('NVDA/ratios/history').expect(200)).body as RatiosHistoryResponse).points,
      ).toEqual([]);
      await http('AAPL/ratios/history?period=mes').expect(400);
      await http('AAPL/ratios/history?limit=5').expect(400);
    });
  });

  describe('GET /earnings', () => {
    it('la próxima fecha y el historial, del más reciente al más antiguo, con Cache-Control public, max-age=300', async () => {
      const response = await http('AAPL/earnings').expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=300');
      const body = response.body as EarningsResponse;
      expect(body.next).toEqual({
        fiscalYear: 2027,
        fiscalQuarter: 1,
        periodEnd: '2026-12-31',
        reportDate: '2027-01-29',
        epsActual: null,
        epsEstimate: 2.45,
        revenueActual: null,
        revenueEstimate: 135_000_000_000,
      });
      expect(body.history.length).toBeGreaterThan(0);
      expect(body.history.every((report) => report.epsActual !== null)).toBe(true);
      const keys = body.history.map((report) => report.fiscalYear * 10 + report.fiscalQuarter);
      expect(keys).toEqual([...keys].sort((a, b) => b - a));
      expect(body.history[0]).toMatchObject({
        fiscalYear: 2026,
        fiscalQuarter: 4,
        epsActual: 2.1,
        epsEstimate: 2.0263,
      });
    });

    it('sin datos: next null e historial vacío', async () => {
      expect((await http('NVDA/earnings').expect(200)).body).toEqual({
        symbol: 'NVDA',
        next: null,
        history: [],
      });
    });
  });

  describe('GET /recommendations', () => {
    it('los últimos 12 meses, del más reciente al más antiguo, con Cache-Control public, max-age=300', async () => {
      const response = await http('AAPL/recommendations').expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=300');
      const body = response.body as RecommendationsResponse;
      expect(body.trends.length).toBeLessThanOrEqual(12);
      expect(body.trends.length).toBeGreaterThan(0);
      const periods = body.trends.map((trend) => trend.period);
      expect(periods).toEqual([...periods].sort().reverse());
      expect(body.trends[0]).toEqual({
        period: '2026-12-01',
        strongBuy: 12,
        buy: 21,
        hold: 13,
        sell: 3,
        strongSell: 2,
      });
    });

    it('sin datos: lista vacía', async () => {
      expect((await http('NVDA/recommendations').expect(200)).body).toEqual({
        symbol: 'NVDA',
        trends: [],
      });
    });
  });

  it('el estado de las cargas no depende de las lecturas: los GET de datos nunca escriben', async () => {
    const before = await prisma.fundamentalsStatus.findMany({ orderBy: { instrumentId: 'asc' } });

    await http('AAPL/financials').expect(200);
    await http('AAPL/ratios/history').expect(200);
    await http('AAPL/earnings').expect(200);
    await http('AAPL/recommendations').expect(200);

    expect(await prisma.fundamentalsStatus.findMany({ orderBy: { instrumentId: 'asc' } })).toEqual(
      before,
    );
  });
});

/** BPA diluido de los últimos cuatro trimestres normalizados (para comprobar el P/E). */
function ttmEps(data: {
  quarter: Array<{ income: { epsDiluted: number | null; epsBasic: number | null } }>;
}): number {
  return data.quarter
    .slice(0, 4)
    .reduce((total, row) => total + (row.income.epsDiluted ?? row.income.epsBasic ?? 0), 0);
}
