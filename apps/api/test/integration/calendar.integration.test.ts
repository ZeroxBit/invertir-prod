import type {
  ApiErrorBody,
  EarningsCalendarItem,
  EarningsCalendarResponse,
} from '@invertir/shared';
import type { CalendarState, EarningsHour, Prisma } from '@prisma/client';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { startTestApi, type TestApi } from './harness';
import { TEST_REDIS_DB, TEST_REDIS_URL } from './test-db';

/**
 * Hoy en los tests es el miércoles 2026-04-01 (reloj fijo y zona UTC-5): la semana actual va del
 * lunes 2026-03-30 al domingo 2026-04-05.
 */
const WEEK_FROM = '2026-03-30';
const WEEK_TO = '2026-04-05';

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

const SYMBOL_ERROR =
  'symbol no es válido: usa de 1 a 20 caracteres (letras, números, ".", "/" y "-"), por ejemplo AAPL, BRK.B o CSPX.L';

describe('Calendario de resultados (integración: API real + PostgreSQL + Redis)', () => {
  let api: TestApi;

  const get = (path: string) => request(api.baseUrl).get(`/api/v1${path}`);
  const calendar = async (query = ''): Promise<EarningsCalendarResponse> =>
    (await get(`/calendar/earnings${query}`).expect(200)).body as EarningsCalendarResponse;
  const symbolsOf = (response: EarningsCalendarResponse): string[] =>
    response.items.map((item) => item.symbol);
  const itemOf = (response: EarningsCalendarResponse, symbol: string): EarningsCalendarItem => {
    const item = response.items.find((candidate) => candidate.symbol === symbol);
    if (!item) throw new Error(`Falta ${symbol} en la respuesta`);
    return item;
  };

  const idOf = async (symbol: string): Promise<number> =>
    (await api.prisma.instrument.findUniqueOrThrow({ where: { symbol } })).id;

  const event = (
    symbol: string,
    date: string,
    overrides: Partial<
      Omit<Prisma.EarningsCalendarEventCreateManyInput, 'symbol' | 'reportDate'>
    > = {},
  ): Prisma.EarningsCalendarEventCreateManyInput => ({
    symbol,
    reportDate: day(date),
    ...overrides,
  });
  const insertEvents = (rows: Prisma.EarningsCalendarEventCreateManyInput[]) =>
    api.prisma.earningsCalendarEvent.createMany({ data: rows });

  const setSync = (
    status: CalendarState,
    overrides: Partial<Omit<Prisma.EarningsCalendarSyncUncheckedCreateInput, 'id' | 'status'>> = {},
  ) => api.prisma.earningsCalendarSync.create({ data: { id: 1, status, ...overrides } });

  type TransactionInput = Omit<
    Prisma.TransactionUncheckedCreateInput,
    'instrumentId' | 'tradeDate' | 'type'
  >;
  async function addTransaction(
    symbol: string,
    type: 'buy' | 'sell' | 'split',
    date: string,
    data: TransactionInput,
  ): Promise<void> {
    await api.prisma.transaction.create({
      data: { instrumentId: await idOf(symbol), type, tradeDate: day(date), ...data },
    });
  }
  const buy = (symbol: string, date: string, quantity: string) =>
    addTransaction(symbol, 'buy', date, { quantity, price: '100' });
  const sell = (symbol: string, date: string, quantity: string) =>
    addTransaction(symbol, 'sell', date, { quantity, price: '110' });
  const split = (symbol: string, date: string, splitFrom: number, splitTo: number) =>
    addTransaction(symbol, 'split', date, { splitFrom, splitTo });
  const favorite = async (symbol: string, position: number) => {
    await api.prisma.favorite.create({ data: { instrumentId: await idOf(symbol), position } });
  };

  const clean = async () => {
    await api.prisma.earningsCalendarEvent.deleteMany();
    await api.prisma.earningsCalendarSync.deleteMany();
    await api.prisma.favorite.deleteMany();
    await api.prisma.transaction.deleteMany();
  };

  beforeAll(async () => {
    api = await startTestApi();
  });

  afterAll(async () => {
    await clean();
    await api.stop();
  });

  beforeEach(clean);

  describe('rango de fechas', () => {
    it('sin parámetros devuelve la semana actual (lunes a domingo), con los dos extremos incluidos', async () => {
      await insertEvents([
        event('BEFORE', '2026-03-29'), // domingo anterior
        event('MONDAY', WEEK_FROM),
        event('WEDNES', '2026-04-01'),
        event('SUNDAY', WEEK_TO),
        event('AFTER', '2026-04-06'), // lunes siguiente
      ]);

      const response = await calendar();

      expect(response.from).toBe(WEEK_FROM);
      expect(response.to).toBe(WEEK_TO);
      expect(symbolsOf(response)).toEqual(['MONDAY', 'WEDNES', 'SUNDAY']);
    });

    it('responde con no-store (la marca mine es personal)', async () => {
      const response = await get('/calendar/earnings').expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it('con from y to devuelve ese rango, con los dos extremos incluidos', async () => {
      await insertEvents([
        event('OUT1', '2026-04-09'),
        event('IN1', '2026-04-10'),
        event('IN2', '2026-04-20'),
        event('IN3', '2026-04-30'),
        event('OUT2', '2026-05-01'),
      ]);

      const response = await calendar('?from=2026-04-10&to=2026-04-30');

      expect(response.from).toBe('2026-04-10');
      expect(response.to).toBe('2026-04-30');
      expect(symbolsOf(response)).toEqual(['IN1', 'IN2', 'IN3']);
    });

    it('con una sola fecha, la otra es 6 días después (from) o antes (to)', async () => {
      await insertEvents([
        event('D03', '2026-04-03'),
        event('D04', '2026-04-04'),
        event('D10', '2026-04-10'),
        event('D11', '2026-04-11'),
      ]);

      const fromOnly = await calendar('?from=2026-04-04');
      expect([fromOnly.from, fromOnly.to]).toEqual(['2026-04-04', '2026-04-10']);
      expect(symbolsOf(fromOnly)).toEqual(['D04', 'D10']);

      const toOnly = await calendar('?to=2026-04-10');
      expect([toOnly.from, toOnly.to]).toEqual(['2026-04-04', '2026-04-10']);
      expect(symbolsOf(toOnly)).toEqual(['D04', 'D10']);
    });

    it('un solo día', async () => {
      await insertEvents([event('ONE', '2026-04-02'), event('TWO', '2026-04-03')]);
      expect(symbolsOf(await calendar('?from=2026-04-02&to=2026-04-02'))).toEqual(['ONE']);
    });

    it('acepta 31 días y rechaza 32 (con el bisiesto de 2028)', async () => {
      await get('/calendar/earnings?from=2026-03-01&to=2026-03-31').expect(200);
      await get('/calendar/earnings?from=2028-02-01&to=2028-03-02').expect(200);
      const tooLong = await get('/calendar/earnings?from=2028-02-01&to=2028-03-03').expect(400);
      expect((tooLong.body as ApiErrorBody).message).toBe(
        'El rango no puede pasar de 31 días contando from y to; con symbol puede llegar a 113',
      );
      await get('/calendar/earnings?from=2026-03-01&to=2026-04-01').expect(400);
    });

    it('sin filas, responde 200 con la lista vacía', async () => {
      const response = await calendar();
      expect(response.items).toEqual([]);
    });
  });

  describe('orden', () => {
    it('por fecha, momento de la sesión, ingresos estimados (mayor primero, sin estimación al final) y símbolo', async () => {
      const hour = (value: EarningsHour | null, revenueEstimate: number | null) => ({
        hour: value,
        revenueEstimate,
      });
      await insertEvents([
        event('ZNOHOUR', '2026-04-01', hour(null, 900)),
        event('AFTER1', '2026-04-01', hour('amc', 5)),
        event('NEXTDAY', '2026-04-02', hour('bmo', 1)),
        event('BMOSMALL', '2026-04-01', hour('bmo', 10)),
        event('BMOBIG', '2026-04-01', hour('bmo', 1000)),
        event('BMOB', '2026-04-01', hour('bmo', null)),
        event('BMOA', '2026-04-01', hour('bmo', null)),
        event('MIDDAY', '2026-04-01', hour('dmh', null)),
        event('PREVDAY', '2026-03-31', hour('amc', null)),
      ]);

      const response = await calendar('?from=2026-03-31&to=2026-04-02');

      expect(symbolsOf(response)).toEqual([
        'PREVDAY',
        'BMOBIG',
        'BMOSMALL',
        'BMOA',
        'BMOB',
        'MIDDAY',
        'AFTER1',
        'ZNOHOUR',
        'NEXTDAY',
      ]);
    });

    it('un ingreso estimado de 0 va antes que uno sin estimación', async () => {
      await insertEvents([
        event('NONE', '2026-04-01', { hour: 'bmo' }),
        event('ZERO', '2026-04-01', { hour: 'bmo', revenueEstimate: 0 }),
      ]);
      expect(symbolsOf(await calendar())).toEqual(['ZERO', 'NONE']);
    });
  });

  describe('unión con el catálogo', () => {
    it('trae nombre y tipo del catálogo, también con puntos en el símbolo (BRK.B) y en ETF', async () => {
      await insertEvents([
        event('BRK.B', '2026-04-01', { hour: 'bmo', revenueEstimate: 3 }),
        event('AAPL', '2026-04-01', { hour: 'amc', revenueEstimate: 2 }),
        event('SPY', '2026-04-01', { hour: 'amc', revenueEstimate: 1 }),
      ]);

      const response = await calendar();

      expect(itemOf(response, 'BRK.B').instrument).toEqual({
        name: 'Berkshire Hathaway Inc. Class B',
        type: 'stock',
      });
      expect(itemOf(response, 'AAPL').instrument).toEqual({ name: 'Apple Inc.', type: 'stock' });
      expect(itemOf(response, 'SPY').instrument).toEqual({
        name: 'SPDR S&P 500 ETF Trust',
        type: 'etf',
      });
    });

    it('una empresa que no está en el catálogo sale igual, con instrument null', async () => {
      await insertEvents([event('NOCAT', '2026-04-01'), event('AAPL', '2026-04-01')]);

      const response = await calendar();

      expect(response.items).toHaveLength(2);
      expect(itemOf(response, 'NOCAT').instrument).toBeNull();
      expect(itemOf(response, 'AAPL').instrument).not.toBeNull();
    });

    it('un instrumento del catálogo inactivo también aporta su nombre', async () => {
      const inactive = await api.prisma.instrument.findFirstOrThrow({ where: { isActive: false } });
      await insertEvents([event(inactive.symbol, '2026-04-01')]);

      const response = await calendar();

      expect(itemOf(response, inactive.symbol).instrument).toEqual({
        name: inactive.name,
        type: inactive.type,
      });
    });

    it('no repite una fila por la unión (el símbolo del catálogo es único)', async () => {
      await insertEvents([event('AAPL', '2026-04-01'), event('AAPL', '2026-04-02')]);
      expect(symbolsOf(await calendar())).toEqual(['AAPL', 'AAPL']);
    });

    it('devuelve todos los campos de la fila, con los nulos como null y los números como números', async () => {
      await insertEvents([
        event('AAPL', '2026-04-01', {
          hour: 'amc',
          fiscalYear: 2026,
          fiscalQuarter: 1,
          epsEstimate: 1.62,
          epsActual: -0.25,
          revenueEstimate: 124_000_000_000,
          revenueActual: 0,
        }),
        event('MSFT', '2026-04-01'),
      ]);

      const response = await calendar();

      expect(itemOf(response, 'AAPL')).toEqual({
        symbol: 'AAPL',
        date: '2026-04-01',
        hour: 'amc',
        fiscalYear: 2026,
        fiscalQuarter: 1,
        epsEstimate: 1.62,
        epsActual: -0.25,
        revenueEstimate: 124_000_000_000,
        revenueActual: 0,
        instrument: { name: 'Apple Inc.', type: 'stock' },
        mine: false,
      });
      expect(itemOf(response, 'MSFT')).toEqual({
        symbol: 'MSFT',
        date: '2026-04-01',
        hour: null,
        fiscalYear: null,
        fiscalQuarter: null,
        epsEstimate: null,
        epsActual: null,
        revenueEstimate: null,
        revenueActual: null,
        instrument: { name: 'Microsoft Corporation', type: 'stock' },
        mine: false,
      });
    });
  });

  describe('symbol', () => {
    beforeEach(async () => {
      await insertEvents([
        event('AAPL', '2026-04-01'),
        event('AAPL', '2026-07-01'),
        event('AAP', '2026-04-01'),
        event('ZAPL', '2026-04-01'),
        event('BRK.B', '2026-04-02'),
        event('NOCAT', '2026-04-03'),
      ]);
    });

    it('filtra por ese símbolo exacto (AAP no trae AAPL ni ZAPL)', async () => {
      expect(symbolsOf(await calendar('?symbol=AAP'))).toEqual(['AAP']);
      expect(symbolsOf(await calendar('?symbol=AAPL'))).toEqual(['AAPL']);
    });

    it('lo normaliza (minúsculas y espacios) y admite símbolos con punto', async () => {
      expect(symbolsOf(await calendar('?symbol=%20aapl%20'))).toEqual(['AAPL']);
      expect(symbolsOf(await calendar('?symbol=brk.b'))).toEqual(['BRK.B']);
    });

    it('un símbolo fuera del catálogo no es un 404: devuelve lo que haya', async () => {
      const response = await calendar('?symbol=NOCAT');
      expect(response.items).toHaveLength(1);
      expect(response.items[0]).toMatchObject({ symbol: 'NOCAT', instrument: null });
    });

    it('un símbolo sin filas (esté o no en el catálogo) devuelve la lista vacía', async () => {
      expect((await calendar('?symbol=MSFT')).items).toEqual([]);
      expect((await calendar('?symbol=NOEXISTE')).items).toEqual([]);
    });

    it('con symbol, el rango puede abarcar de hoy a hoy + 91 días (la ficha) y hasta 113 días', async () => {
      // Hoy + 91 días = 2026-07-01.
      const sheet = await calendar('?symbol=AAPL&from=2026-04-01&to=2026-07-01');
      expect(sheet.items.map((item) => item.date)).toEqual(['2026-04-01', '2026-07-01']);

      await get('/calendar/earnings?symbol=AAPL&from=2026-03-11&to=2026-07-01').expect(200); // 113 días
      const tooLong = await get(
        '/calendar/earnings?symbol=AAPL&from=2026-03-10&to=2026-07-01',
      ).expect(400); // 114 días
      expect((tooLong.body as ApiErrorBody).message).toBe(
        'El rango de un símbolo no puede pasar de 113 días contando from y to',
      );
    });

    it('sin symbol, ese mismo rango largo se rechaza', async () => {
      await get('/calendar/earnings?from=2026-04-01&to=2026-07-01').expect(400);
    });

    it('con symbol y sin fechas: la semana actual', async () => {
      expect(symbolsOf(await calendar('?symbol=AAPL'))).toEqual(['AAPL']);
      expect((await calendar('?symbol=AAPL')).to).toBe(WEEK_TO);
    });
  });

  describe('mine (favoritos y posiciones abiertas)', () => {
    const SYMBOLS = [
      'AAPL', // favorito
      'MSFT', // posición abierta
      'NVDA', // compra y venta total: cerrada
      'TSLA', // compra 10, split 1:2 y venta de 20: reducida a cero
      'AMZN', // compra 10, split 1:2 y venta de 10: sigue abierta (quedan 10)
      'QQQ', // compra 20, split inverso 2:1 y venta de 10: reducida a cero
      'JPM', // favorito con una posición cerrada
      'NODATA', // posición abierta de un valor sin cotización
      'WMT', // ni favorito ni posición
      'BRK.B', // favorito con punto en el símbolo
      'NOCAT', // fuera del catálogo
    ];

    beforeEach(async () => {
      await insertEvents(SYMBOLS.map((symbol) => event(symbol, '2026-04-01')));

      await favorite('AAPL', 1);
      await favorite('JPM', 2);
      await favorite('BRK.B', 3);

      await buy('MSFT', '2026-01-05', '10');

      await buy('NVDA', '2026-01-05', '10');
      await sell('NVDA', '2026-02-05', '10');

      await buy('TSLA', '2026-01-05', '10');
      await split('TSLA', '2026-02-01', 1, 2);
      await sell('TSLA', '2026-02-10', '20');

      await buy('AMZN', '2026-01-05', '10');
      await split('AMZN', '2026-02-01', 1, 2);
      await sell('AMZN', '2026-02-10', '10');

      await buy('QQQ', '2026-01-05', '20');
      await split('QQQ', '2026-02-01', 2, 1);
      await sell('QQQ', '2026-02-10', '10');

      await buy('JPM', '2026-01-05', '5');
      await sell('JPM', '2026-02-05', '5');

      await buy('NODATA', '2026-01-05', '3');
    });

    it('es true con un favorito o una posición abierta, y false con una cerrada o reducida a cero', async () => {
      const response = await calendar();
      const mine = Object.fromEntries(response.items.map((item) => [item.symbol, item.mine]));

      expect(mine).toEqual({
        AAPL: true,
        MSFT: true,
        NVDA: false,
        TSLA: false,
        AMZN: true,
        QQQ: false,
        JPM: true,
        NODATA: true,
        WMT: false,
        'BRK.B': true,
        NOCAT: false,
      });
    });

    it('una posición cerrada deja de contar, pero si se vuelve a comprar, cuenta otra vez', async () => {
      await buy('NVDA', '2026-03-01', '1');
      expect(itemOf(await calendar(), 'NVDA').mine).toBe(true);
    });

    it('un favorito que se quita deja de ser mine', async () => {
      await api.prisma.favorite.deleteMany({ where: { instrument: { symbol: 'AAPL' } } });
      expect(itemOf(await calendar(), 'AAPL').mine).toBe(false);
    });

    it('con symbol, también marca mine', async () => {
      expect(itemOf(await calendar('?symbol=MSFT'), 'MSFT').mine).toBe(true);
      expect(itemOf(await calendar('?symbol=TSLA'), 'TSLA').mine).toBe(false);
    });

    it('no usa cotizaciones: una posición abierta sin ninguna sigue contando', async () => {
      expect(
        await api.prisma.quoteLatest.count({ where: { instrument: { symbol: 'NODATA' } } }),
      ).toBe(0);
      expect(itemOf(await calendar(), 'NODATA').mine).toBe(true);
    });
  });

  describe('coverage y state', () => {
    it('sin fila de estado: pending, sin cobertura, sin mensaje ni fecha', async () => {
      const response = await calendar();
      expect(response.coverage).toEqual({ from: null, to: null });
      expect(response.state).toEqual({
        status: 'pending',
        message: null,
        updatedAt: null,
        refreshing: false,
      });
    });

    it('pending', async () => {
      await setSync('pending');
      const response = await calendar();
      expect(response.coverage).toEqual({ from: null, to: null });
      expect(response.state).toEqual({
        status: 'pending',
        message: null,
        updatedAt: null,
        refreshing: false,
      });
    });

    it('ready: cobertura en días de calendario y updatedAt = fetched_at (no updated_at)', async () => {
      await setSync('ready', {
        fetchedAt: new Date('2026-04-01T11:00:00.000Z'),
        coveredFrom: day('2026-03-11'),
        coveredTo: day('2026-07-01'),
        updatedAt: new Date('2026-04-01T11:59:00.000Z'),
      });

      const response = await calendar();

      expect(response.coverage).toEqual({ from: '2026-03-11', to: '2026-07-01' });
      expect(response.state).toEqual({
        status: 'ready',
        message: null,
        updatedAt: '2026-04-01T11:00:00.000Z',
        refreshing: false,
      });
    });

    it('loading: refreshing es true y conserva la descarga anterior y la cobertura', async () => {
      await setSync('loading', {
        fetchedAt: new Date('2026-04-01T10:00:00.000Z'),
        coveredFrom: day('2026-03-11'),
        coveredTo: day('2026-07-01'),
        updatedAt: new Date('2026-04-01T11:30:00.000Z'),
      });

      const response = await calendar();

      expect(response.coverage).toEqual({ from: '2026-03-11', to: '2026-07-01' });
      expect(response.state).toEqual({
        status: 'loading',
        message: null,
        updatedAt: '2026-04-01T10:00:00.000Z',
        refreshing: true,
      });
    });

    it('loading en la primera descarga: sin fecha ni cobertura', async () => {
      await setSync('loading');
      const response = await calendar();
      expect(response.coverage).toEqual({ from: null, to: null });
      expect(response.state).toEqual({
        status: 'loading',
        message: null,
        updatedAt: null,
        refreshing: true,
      });
    });

    it('error: con el mensaje y la última descarga correcta', async () => {
      await setSync('error', {
        message: 'Finnhub respondió 500',
        fetchedAt: new Date('2026-04-01T09:00:00.000Z'),
        coveredFrom: day('2026-03-11'),
        coveredTo: day('2026-07-01'),
      });

      const response = await calendar();

      expect(response.coverage).toEqual({ from: '2026-03-11', to: '2026-07-01' });
      expect(response.state).toEqual({
        status: 'error',
        message: 'Finnhub respondió 500',
        updatedAt: '2026-04-01T09:00:00.000Z',
        refreshing: false,
      });
    });

    it('unavailable: con el mensaje', async () => {
      await setSync('unavailable', { message: 'Falta la clave de Finnhub (FINNHUB_API_KEY)' });
      const response = await calendar();
      expect(response.state).toEqual({
        status: 'unavailable',
        message: 'Falta la clave de Finnhub (FINNHUB_API_KEY)',
        updatedAt: null,
        refreshing: false,
      });
    });

    it.each(['pending', 'loading', 'ready'] as const)(
      '%s no enseña un mensaje que quedó de un error anterior',
      async (status) => {
        await setSync(status, { message: 'Error viejo' });
        expect((await calendar()).state.message).toBeNull();
      },
    );

    it('la cobertura no depende del rango pedido', async () => {
      await setSync('ready', {
        fetchedAt: new Date('2026-04-01T11:00:00.000Z'),
        coveredFrom: day('2026-03-11'),
        coveredTo: day('2026-07-01'),
      });
      const response = await calendar('?from=2020-01-01&to=2020-01-31');
      expect(response.coverage).toEqual({ from: '2026-03-11', to: '2026-07-01' });
    });

    it('un cambio de estado se ve en la siguiente petición (no hay caché)', async () => {
      await setSync('ready', { fetchedAt: new Date('2026-04-01T11:00:00.000Z') });
      expect((await calendar()).state.status).toBe('ready');
      await api.prisma.earningsCalendarSync.update({
        where: { id: 1 },
        data: { status: 'loading' },
      });
      expect((await calendar()).state).toMatchObject({ status: 'loading', refreshing: true });
    });
  });

  describe('peticiones inválidas', () => {
    it.each([
      [
        'from=2026-02-30',
        'from debe ser una fecha real con formato AAAA-MM-DD, por ejemplo 2026-03-02',
      ],
      [
        'to=2027-02-29',
        'to debe ser una fecha real con formato AAAA-MM-DD, por ejemplo 2026-03-02',
      ],
      [
        'from=01-04-2026',
        'from debe ser una fecha real con formato AAAA-MM-DD, por ejemplo 2026-03-02',
      ],
      ['from=2026-04-02&to=2026-04-01', 'to no puede ser anterior a from'],
      ['symbol=AAPL%20MSFT%3B', SYMBOL_ERROR],
      ['symbol=', SYMBOL_ERROR],
      ['limit=10', 'El parámetro "limit" no es válido para este endpoint'],
    ])('400 con %s, con el mensaje en español y sin caché', async (query, message) => {
      const response = await get(`/calendar/earnings?${query}`).expect(400);

      expect((response.body as ApiErrorBody).message).toContain(message);
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('un rango imposible en el límite del calendario es un 400, no un 500', async () => {
      const response = await get('/calendar/earnings?from=9999-12-31').expect(400);
      expect((response.body as ApiErrorBody).message).toBe(
        'La fecha pedida queda fuera del rango de fechas admitido',
      );
    });
  });

  describe('nunca pide nada al worker', () => {
    it('ninguna petición, con cualquier estado, publica en los canales de la API', async () => {
      const received: string[] = [];
      const watcher = new Redis(TEST_REDIS_URL);
      watcher.on('pmessage', (_pattern, channel) => received.push(channel));
      // Todos los canales de esta API llevan el sufijo de la base de datos de Redis.
      await watcher.psubscribe(`*:db${TEST_REDIS_DB}`);
      try {
        await insertEvents([event('AAPL', '2026-04-01')]);
        for (const status of ['pending', 'loading', 'error', 'unavailable', 'ready'] as const) {
          await api.prisma.earningsCalendarSync.deleteMany();
          await setSync(status, { message: 'm' });
          await calendar();
          await calendar('?symbol=AAPL');
        }
        await api.prisma.earningsCalendarSync.deleteMany();
        await calendar();

        // Redis entrega en orden: cuando llega el aviso de control, todo lo anterior ya llegó.
        await api.redis.publish(`calendar-control:db${TEST_REDIS_DB}`, 'fin');
        const deadline = Date.now() + 3000;
        while (!received.includes(`calendar-control:db${TEST_REDIS_DB}`)) {
          if (Date.now() > deadline) throw new Error('Tiempo de espera agotado');
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(received).toEqual([`calendar-control:db${TEST_REDIS_DB}`]);
      } finally {
        watcher.disconnect();
      }
    });
  });

  describe('índices', () => {
    it('la BD tiene el índice por report_date y el símbolo del catálogo es único', async () => {
      const indexes = await api.prisma.$queryRaw<{ indexname: string }[]>`
        SELECT indexname FROM pg_indexes
        WHERE tablename IN ('earnings_calendar', 'instruments')
      `;
      const names = indexes.map((row) => row.indexname);
      expect(names).toContain('earnings_calendar_report_date_idx');
      expect(names).toContain('earnings_calendar_pkey');
      expect(names).toContain('instruments_symbol_key');
    });
  });

  describe('rendimiento (una semana de temporada alta: 1,500 filas)', () => {
    const ROWS = 1500;
    const IN_CATALOG = 1100;
    const OFF_WEEK = 8000;
    const symbolAt = (index: number) => `PF${String(index).padStart(4, '0')}`;

    beforeAll(async () => {
      await api.prisma.instrument.createMany({
        data: Array.from({ length: IN_CATALOG }, (_unused, index) => ({
          symbol: symbolAt(index),
          name: `Empresa de prueba ${index}`,
          exchange: 'NYSE',
          micCode: 'XNYS',
          type: 'stock' as const,
          currency: 'USD',
        })),
      });
    });

    afterAll(async () => {
      await clean();
      await api.prisma.instrument.deleteMany({ where: { symbol: { startsWith: 'PF' } } });
    });

    it('responde en menos de 200 ms con 1,500 filas de la semana, 1,100 del catálogo y 8,000 filas fuera del rango', async () => {
      const weekDates = [WEEK_FROM, '2026-03-31', '2026-04-01', '2026-04-02', '2026-04-03'];
      const hours: Array<EarningsHour | null> = ['bmo', 'amc', null, 'dmh'];
      await insertEvents(
        Array.from({ length: ROWS }, (_unused, index) =>
          event(symbolAt(index), weekDates[index % weekDates.length] as string, {
            hour: hours[index % hours.length] ?? null,
            fiscalYear: 2026,
            fiscalQuarter: 1,
            epsEstimate: index % 7 === 0 ? null : index / 100,
            revenueEstimate: index % 5 === 0 ? null : (ROWS - index) * 1_000_000,
          }),
        ),
      );
      // El resto de la ventana descargada: no debe frenar la consulta de la semana.
      const otherDates = Array.from({ length: 90 }, (_unused, offset) => {
        const date = new Date(day('2026-04-06').getTime() + offset * 86_400_000);
        return date.toISOString().slice(0, 10);
      });
      for (let start = 0; start < OFF_WEEK; start += 2000) {
        await insertEvents(
          Array.from({ length: Math.min(2000, OFF_WEEK - start) }, (_unused, offset) => {
            const index = start + offset;
            return event(`OW${String(index).padStart(5, '0')}`, otherDates[index % 90] as string);
          }),
        );
      }
      await api.prisma.$executeRaw`ANALYZE earnings_calendar`;
      await api.prisma.$executeRaw`ANALYZE instruments`;

      // Mis valores: 20 favoritos, 10 posiciones abiertas y alguna cerrada.
      for (let index = 0; index < 20; index += 1) await favorite(symbolAt(index), index + 1);
      for (let index = 20; index < 30; index += 1) await buy(symbolAt(index), '2026-01-05', '10');
      await buy(symbolAt(30), '2026-01-05', '10');
      await sell(symbolAt(30), '2026-02-05', '10');

      const measure = async (): Promise<{ ms: number; body: EarningsCalendarResponse }> => {
        const start = performance.now();
        const response = await get('/calendar/earnings').expect(200);
        return { ms: performance.now() - start, body: response.body as EarningsCalendarResponse };
      };

      await measure(); // calentamiento: conexiones y plan de la consulta
      const runs: number[] = [];
      let body: EarningsCalendarResponse | undefined;
      for (let run = 0; run < 15; run += 1) {
        const result = await measure();
        runs.push(result.ms);
        body = result.body;
      }
      runs.sort((a, b) => a - b);
      const median = runs[Math.floor(runs.length / 2)] as number;
      const worst = runs[runs.length - 1] as number;
      console.info(
        `[calendario] ${ROWS} filas de la semana (${OFF_WEEK} fuera del rango): ` +
          `mínimo ${(runs[0] as number).toFixed(1)} ms, mediana ${median.toFixed(1)} ms, ` +
          `máximo ${worst.toFixed(1)} ms (15 peticiones HTTP completas)`,
      );

      expect(body?.items).toHaveLength(ROWS);
      expect(body?.items.filter((item) => item.instrument !== null)).toHaveLength(IN_CATALOG);
      expect(
        body?.items
          .filter((item) => item.mine)
          .map((item) => item.symbol)
          .sort(),
      ).toEqual(Array.from({ length: 30 }, (_unused, index) => symbolAt(index)));
      expect(median).toBeLessThan(200);
    });

    it('lee las filas con UNA consulta, sin una por empresa', async () => {
      await insertEvents(
        Array.from({ length: 300 }, (_unused, index) => event(symbolAt(index), WEEK_FROM)),
      );
      const rows = vi.spyOn(api.prisma, '$queryRaw');
      const instruments = vi.spyOn(api.prisma.instrument, 'findMany');
      const events = vi.spyOn(api.prisma.earningsCalendarEvent, 'findMany');
      try {
        expect((await calendar()).items).toHaveLength(300);
        expect(rows).toHaveBeenCalledTimes(1);
        expect(events).not.toHaveBeenCalled();
        // El catálogo solo se consulta (una vez, con todos los ids) para las posiciones abiertas.
        expect(instruments.mock.calls.length).toBeLessThanOrEqual(1);
      } finally {
        vi.restoreAllMocks();
      }
    });
  });
});
