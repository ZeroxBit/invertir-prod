import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ApiErrorBody, SavedScreen, ScreenerResponse } from '@invertir/shared';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { CLOCK } from '../src/common/clock';
import { InstrumentsRepository } from '../src/instruments/instruments.repository';
import { MarketDataKindService } from '../src/market-data/market-data-kind.service';
import { MySymbolsService } from '../src/my-symbols/my-symbols.service';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  SavedScreensRepository,
  type SavedScreenRecord,
} from '../src/screener/saved-screens.repository';
import {
  DUPLICATE_NAME_ERROR,
  LIMIT_REACHED_ERROR,
  notFoundError,
} from '../src/screener/saved-screens.service';
import { ScreenerRepository } from '../src/screener/screener.repository';
import type { UniverseRecord } from '../src/screener/screener.types';
import { withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP del filtro de acciones con los repositorios simulados (sin BD ni Redis reales). */

const START = new Date('2026-12-10T22:00:00.000Z');

const record = (
  id: number,
  symbol: string,
  overrides: Partial<UniverseRecord> = {},
): UniverseRecord => ({
  id,
  symbol,
  name: `${symbol} Inc.`,
  type: 'stock',
  exchange: 'NASDAQ',
  currency: 'USD',
  price: 100,
  changePercent: 1,
  volume: 1000,
  quotedAt: new Date('2026-12-10T21:00:00.000Z'),
  hasProfile: true,
  industry: 'Technology',
  marketCap: 1_000_000_000,
  sharesOutstanding: null,
  beta: null,
  sicCode: null,
  profileFetchedAt: null,
  ...overrides,
});

const saved = (id: number, name: string, params = ''): SavedScreenRecord => ({
  id,
  name,
  params,
  createdAt: new Date('2026-12-09T10:00:00.000Z'),
  updatedAt: new Date('2026-12-09T11:00:00.000Z'),
});

describe('Filtro de acciones (HTTP, repositorios y Redis simulados)', () => {
  let app: INestApplication;
  /** El reloj de la API: cada test lo adelanta más de 60 s para empezar con la caché del filtro vacía. */
  let now = START;
  const screener = {
    loadUniverse: vi.fn<ScreenerRepository['loadUniverse']>(),
    loadCloses: vi.fn<ScreenerRepository['loadCloses']>(),
    loadStatements: vi.fn<ScreenerRepository['loadStatements']>(),
  };
  const instruments = { findStatsMany: vi.fn<InstrumentsRepository['findStatsMany']>() };
  const savedScreens = {
    list: vi.fn<SavedScreensRepository['list']>(),
    create: vi.fn<SavedScreensRepository['create']>(),
    update: vi.fn<SavedScreensRepository['update']>(),
    remove: vi.fn<SavedScreensRepository['remove']>(),
  };
  const mySymbols = { symbols: vi.fn<MySymbolsService['symbols']>() };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(CLOCK)
        .useValue(() => now)
        .overrideProvider(ScreenerRepository)
        .useValue(screener)
        .overrideProvider(InstrumentsRepository)
        .useValue(instruments)
        .overrideProvider(SavedScreensRepository)
        .useValue(savedScreens)
        .overrideProvider(MySymbolsService)
        .useValue(mySymbols)
        .overrideProvider(MarketDataKindService)
        .useValue({ read: vi.fn().mockResolvedValue('real') }),
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    now = new Date(now.getTime() + 61_000);
    screener.loadUniverse.mockReset().mockResolvedValue([
      record(1, 'AAPL', { industry: 'Technology', marketCap: 3_000_000_000_000 }),
      record(2, 'JPM', { industry: 'Banks', exchange: 'NYSE', marketCap: 800_000_000_000 }),
      record(3, 'XOM', {
        industry: 'Hotels, Restaurants & Leisure',
        exchange: 'NYSE',
        marketCap: 400_000_000_000,
      }),
      record(4, 'SPY', { type: 'etf', exchange: 'NYSE ARCA', industry: null, marketCap: null }),
    ]);
    screener.loadCloses.mockReset().mockResolvedValue(new Map());
    screener.loadStatements.mockReset().mockResolvedValue(new Map());
    instruments.findStatsMany.mockReset().mockResolvedValue(new Map());
    mySymbols.symbols.mockReset().mockResolvedValue(new Set(['JPM']));
    for (const mock of Object.values(savedScreens)) mock.mockReset();
  });

  describe('GET /api/v1/screener', () => {
    const get = (query = '') => http().get(`/api/v1/screener${query}`);
    const symbols = (response: { body: unknown }) =>
      (response.body as ScreenerResponse).rows.map((row) => row.symbol);

    it('200 con el contrato completo y Cache-Control no-store', async () => {
      const response = await get().expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const body = response.body as ScreenerResponse;
      expect(symbols(response)).toEqual(['AAPL', 'JPM', 'XOM', 'SPY']);
      expect(body).toMatchObject({
        truncated: false,
        universe: 4,
        matched: 4,
        missingData: 0,
        options: {
          exchanges: ['NASDAQ', 'NYSE', 'NYSE ARCA'],
          industries: ['Banks', 'Hotels, Restaurants & Leisure', 'Technology'],
        },
        pricesAsOf: '2026-12-10T21:00:00.000Z',
      });
      expect(body.rows[1]).toMatchObject({ symbol: 'JPM', mine: true });
      expect(Object.keys(body.rows[0] ?? {}).sort()).toEqual(
        [
          'symbol',
          'name',
          'type',
          'exchange',
          'currency',
          'price',
          'changePercent',
          'volume',
          'quotedAt',
          'stale',
          'dailyOnly',
          'marketCap',
          'pe',
          'dividendYield',
          'industry',
          'rsi',
          'sma50',
          'sma200',
          'aboveSma50',
          'aboveSma200',
          'high52w',
          'low52w',
          'distanceFromHigh',
          'perf1m',
          'perf3m',
          'perf1y',
          'sparkline',
          'mine',
        ].sort(),
      );
    });

    it('lee los parámetros REPETIDOS de la cadena de consulta cruda (industria, bolsa, tipo)', async () => {
      expect(
        symbols(await get('?industria=Banks&industria=Technology&orden=simbolo').expect(200)),
      ).toEqual(['AAPL', 'JPM']);
      expect(symbols(await get('?bolsa=NYSE&bolsa=NASDAQ&orden=simbolo').expect(200))).toEqual([
        'AAPL',
        'JPM',
        'XOM',
      ]);
      expect(symbols(await get('?tipo=etf').expect(200))).toEqual(['SPY']);
    });

    it('una industria con comas y espacios codificados llega entera', async () => {
      const industry = encodeURIComponent('Hotels, Restaurants & Leisure');
      expect(symbols(await get(`?industria=${industry}`).expect(200))).toEqual(['XOM']);
    });

    it('los mismos parámetros que la URL de la web: rangos en millones, orden y mis valores', async () => {
      expect(symbols(await get('?cap_min=500000').expect(200))).toEqual(['AAPL', 'JPM']);
      expect(symbols(await get('?orden=simbolo&dir=desc').expect(200))).toEqual([
        'XOM',
        'SPY',
        'JPM',
        'AAPL',
      ]);
      expect(symbols(await get('?ver=mios').expect(200))).toEqual(['JPM']);
      // `vista` es solo de la web: la API la acepta y la ignora.
      expect(symbols(await get('?vista=tecnico&tipo=etf').expect(200))).toEqual(['SPY']);
    });

    it('maximo_min=-5 («cerca de máximos») filtra por la distancia al máximo de 52 semanas', async () => {
      // Precio 100 en todos: AAPL a 200 (-50 %), JPM a 102 (-1,96 %); XOM y SPY sin velas.
      instruments.findStatsMany.mockResolvedValue(
        new Map([
          [1, { high: 200, low: 50 }],
          [2, { high: 102, low: 90 }],
        ]),
      );

      const near = await get('?maximo_min=-5').expect(200);
      expect(symbols(near)).toEqual(['JPM']);
      expect(near.body).toMatchObject({ matched: 1, missingData: 2 });
      expect(symbols(await get('?maximo_max=-10').expect(200))).toEqual(['AAPL']);
      expect(symbols(await get('?maximo_max=0&orden=maximo').expect(200))).toEqual(['JPM', 'AAPL']);
      const outOfRange = await get('?maximo_max=5').expect(400);
      const [message] = (outOfRange.body as ApiErrorBody).message as string[];
      expect(message).toContain('«maximo_max»');
      expect(message).toContain('de -100 a 0');
    });

    it('dailyOnly: true solo en los ETF de cierre diario (como intraday: false de la ficha)', async () => {
      screener.loadUniverse.mockResolvedValue([
        record(1, 'AAPL'),
        record(2, 'SPY', { type: 'etf', exchange: 'NYSE ARCA' }),
        record(3, 'CSPX.L', { type: 'etf', exchange: 'LSE' }),
      ]);

      const response = await get('?orden=simbolo').expect(200);

      expect(
        (response.body as ScreenerResponse).rows.map((row) => [row.symbol, row.dailyOnly]),
      ).toEqual([
        ['AAPL', false],
        ['CSPX.L', true],
        ['SPY', false],
      ]);
    });

    it('el dato que falta deja el valor fuera y se cuenta en missingData', async () => {
      const response = await get('?cap_min=1').expect(200);
      expect(symbols(response)).toEqual(['AAPL', 'JPM', 'XOM']);
      expect((response.body as ScreenerResponse).missingData).toBe(1); // SPY
    });

    it.each([
      ['pe_min=abc', '«pe_min»: «abc» no es un número.'],
      ['pe_min=30&pe_max=10', '«pe_min»: el mínimo (30) es mayor que el máximo («pe_max»: 10).'],
      ['rsi_max=101', '«rsi_max»: 101 está fuera de los límites (de 0 a 100).'],
      ['sma50=sube', '«sma50»: «sube» no es válido; los valores son «encima», «debajo».'],
      ['tipo=bono', '«tipo»: «bono» no es válido; los valores son «accion», «etf».'],
      ['ver=todos', '«ver»: «todos» no es válido; el único valor es «mios».'],
      ['orden=precio_raro', '«orden»: «precio_raro»'],
      ['dir=arriba', '«dir»: «arriba» no es válido; los valores son «asc», «desc».'],
      ['nada=1', '«nada»: parámetro desconocido.'],
      ['pe_min=1&pe_min=2', '«pe_min»: se repite 2 veces y solo admite un valor.'],
      ['vol_min=1.5', '«vol_min»: «1.5» debe ser un número entero.'],
      ['industria=', '«industria»: hay un valor vacío.'],
    ])('400 con %s, con el mensaje en español', async (query, message) => {
      const response = await get(`?${query}`).expect(400);

      const messages = (response.body as ApiErrorBody).message;
      expect(Array.isArray(messages)).toBe(true);
      expect((messages as string[]).some((candidate) => candidate.startsWith(message))).toBe(true);
      expect(response.headers['cache-control']).toBeUndefined();
      expect(screener.loadUniverse).not.toHaveBeenCalled();
    });

    it('un 400 da TODOS los errores, no solo el primero', async () => {
      const response = await get('?pe_min=abc&rsi_max=200&nada=1').expect(400);
      expect(((response.body as ApiErrorBody).message as string[]).length).toBe(3);
    });

    it('con la base de datos caída, 503 en español', async () => {
      screener.loadUniverse.mockRejectedValue(
        new Prisma.PrismaClientInitializationError('no hay conexión', '6.0.0'),
      );

      const response = await get().expect(503);

      expect((response.body as ApiErrorBody).message).toBe('La base de datos no está disponible');
    });

    it('la caché de 60 s: dos peticiones seguidas calculan el universo una vez, con otro filtro cada una', async () => {
      await get('?tipo=etf').expect(200);
      const second = await get('?tipo=accion').expect(200);

      expect(symbols(second)).toEqual(['AAPL', 'JPM', 'XOM']);
      expect(screener.loadUniverse).toHaveBeenCalledTimes(1);
      expect(screener.loadCloses).toHaveBeenCalledTimes(1);
      // «Mis valores», en cambio, se lee en cada petición.
      expect(mySymbols.symbols).toHaveBeenCalledTimes(2);
    });
  });

  describe('GET /api/v1/screener/saved', () => {
    it('200 con los filtros ordenados por nombre y no-store', async () => {
      savedScreens.list.mockResolvedValue([
        saved(2, 'zeta', 'tipo=etf'),
        saved(1, 'Álamo', 'pe_max=15'),
        saved(3, 'Beta'),
      ]);

      const response = await http().get('/api/v1/screener/saved').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const body = response.body as SavedScreen[];
      expect(body.map((screen) => screen.name)).toEqual(['Álamo', 'Beta', 'zeta']);
      expect(body[0]).toEqual({
        id: 1,
        name: 'Álamo',
        params: 'pe_max=15',
        createdAt: '2026-12-09T10:00:00.000Z',
        updatedAt: '2026-12-09T11:00:00.000Z',
      });
    });

    it('sin filtros, una lista vacía', async () => {
      savedScreens.list.mockResolvedValue([]);
      expect((await http().get('/api/v1/screener/saved').expect(200)).body).toEqual([]);
    });
  });

  describe('POST /api/v1/screener/saved', () => {
    const post = (body: unknown) =>
      http()
        .post('/api/v1/screener/saved')
        .send(body as object);

    it('201 con el filtro guardado, con el nombre recortado y los parámetros en forma canónica', async () => {
      savedScreens.create.mockImplementation((data) =>
        Promise.resolve({ kind: 'created', record: saved(5, data.name, data.params) }),
      );

      const response = await post({
        name: '  Baratas ',
        params: 'orden=pe&pe_max=15&tipo=accion',
      }).expect(201);

      expect(savedScreens.create).toHaveBeenCalledWith(
        { name: 'Baratas', params: 'tipo=accion&pe_max=15&orden=pe' },
        20,
      );
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toMatchObject({
        id: 5,
        name: 'Baratas',
        params: 'tipo=accion&pe_max=15&orden=pe',
      });
    });

    it('409 con el nombre repetido', async () => {
      savedScreens.create.mockResolvedValue({ kind: 'duplicate' });
      const response = await post({ name: 'Baratas', params: '' }).expect(409);
      expect((response.body as ApiErrorBody).message).toBe(DUPLICATE_NAME_ERROR);
      expect(DUPLICATE_NAME_ERROR).toBe('Ya hay un filtro guardado con ese nombre.');
    });

    it('422 con el tope alcanzado (el nombre repetido sigue siendo 409)', async () => {
      savedScreens.create.mockResolvedValue({ kind: 'limit' });
      const response = await post({ name: 'Otro', params: '' }).expect(422);
      expect((response.body as ApiErrorBody).message).toBe(LIMIT_REACHED_ERROR);
    });

    it.each([
      [{}, ['name es obligatorio', 'params es obligatorio (puede ser un texto vacío)']],
      [{ name: '   ', params: '' }, ['name no puede estar vacío']],
      [{ name: 'a'.repeat(61), params: '' }, ['name admite como máximo 60 caracteres']],
      [{ name: 5, params: '' }, ['name debe ser un texto']],
      [
        { name: 'X', params: 5 },
        ['params debe ser un texto (la cadena de consulta del filtro, puede ser vacía)'],
      ],
      [
        { name: 'X', params: 'pe_min=abc' },
        ['params no es válido: «pe_min»: «abc» no es un número.'],
      ],
      [{ name: 'X', params: '', otra: 1 }, ['La propiedad "otra" no es válida: usa name y params']],
    ])('400 con %j', async (body, messages) => {
      const response = await post(body).expect(400);
      expect((response.body as ApiErrorBody).message).toEqual(messages);
      expect(savedScreens.create).not.toHaveBeenCalled();
    });

    it('400 con un cuerpo que no es un objeto', async () => {
      const response = await http()
        .post('/api/v1/screener/saved')
        .set('Content-Type', 'application/json')
        .send('[1,2]')
        .expect(400);
      expect((response.body as ApiErrorBody).message).toEqual([
        'El cuerpo debe ser un objeto JSON con name y params',
      ]);
    });
  });

  describe('PATCH /api/v1/screener/saved/:id', () => {
    const patch = (id: string | number, body: unknown) =>
      http()
        .patch(`/api/v1/screener/saved/${id}`)
        .send(body as object);

    it('200 con el filtro cambiado', async () => {
      savedScreens.update.mockResolvedValue({
        kind: 'updated',
        record: saved(3, 'Nuevo', 'tipo=etf'),
      });
      const response = await patch(3, { name: ' Nuevo ', params: 'tipo=etf&tipo=etf' }).expect(200);
      expect(savedScreens.update).toHaveBeenCalledWith(3, { name: 'Nuevo', params: 'tipo=etf' });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toMatchObject({ id: 3, name: 'Nuevo', params: 'tipo=etf' });
    });

    it('solo el nombre o solo los parámetros', async () => {
      savedScreens.update.mockResolvedValue({ kind: 'updated', record: saved(3, 'N') });
      await patch(3, { name: 'N' }).expect(200);
      expect(savedScreens.update).toHaveBeenLastCalledWith(3, { name: 'N' });
      await patch(3, { params: '' }).expect(200);
      expect(savedScreens.update).toHaveBeenLastCalledWith(3, { params: '' });
    });

    it('404 si no existe', async () => {
      savedScreens.update.mockResolvedValue({ kind: 'not_found' });
      const response = await patch(99, { name: 'X' }).expect(404);
      expect((response.body as ApiErrorBody).message).toBe(notFoundError(99));
    });

    it('409 con un nombre que ya tiene otro filtro', async () => {
      savedScreens.update.mockResolvedValue({ kind: 'duplicate' });
      const response = await patch(3, { name: 'X' }).expect(409);
      expect((response.body as ApiErrorBody).message).toBe(DUPLICATE_NAME_ERROR);
    });

    it('400 sin name ni params, con parámetros inválidos o con un id que no es un número', async () => {
      const empty = await patch(3, {}).expect(400);
      expect((empty.body as ApiErrorBody).message).toEqual([
        'Indica name o params (o los dos) para cambiar el filtro',
      ]);
      await patch(3, { params: 'zzz=1' }).expect(400);
      const badId = await patch('abc', { name: 'X' }).expect(400);
      expect((badId.body as ApiErrorBody).message).toBe(
        'El id no es válido: debe ser un número entero mayor que cero',
      );
      expect(savedScreens.update).not.toHaveBeenCalled();
    });
  });

  describe('DELETE /api/v1/screener/saved/:id', () => {
    it('204 sin cuerpo', async () => {
      savedScreens.remove.mockResolvedValue(true);
      const response = await http().delete('/api/v1/screener/saved/3').expect(204);
      expect(response.text).toBe('');
      expect(savedScreens.remove).toHaveBeenCalledWith(3);
    });

    it('404 si no existe', async () => {
      savedScreens.remove.mockResolvedValue(false);
      const response = await http().delete('/api/v1/screener/saved/3').expect(404);
      expect((response.body as ApiErrorBody).message).toBe(notFoundError(3));
    });

    it('400 con un id que no es un número', async () => {
      await http().delete('/api/v1/screener/saved/uno').expect(400);
      await http().delete('/api/v1/screener/saved/0').expect(400);
      expect(savedScreens.remove).not.toHaveBeenCalled();
    });
  });
});
