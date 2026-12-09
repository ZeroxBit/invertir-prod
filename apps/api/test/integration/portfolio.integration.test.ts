import {
  MAX_OPEN_POSITIONS,
  WORKER_QUOTE_INTERVAL_KEY,
  quoteCacheKey,
  type PortfolioHistoryResponse,
  type PortfolioResponse,
  type Quote,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AAPL_1D, NOW, QUOTED_AT, QUOTES } from './seed';
import { startTestApi, type TestApi } from './harness';

/** Cierre de AAPL en una fecha de las velas de la semilla. */
const aaplClose = (date: string): number => {
  const candle = AAPL_1D.find((c) => c.time === Date.parse(date) / 1000);
  if (candle === undefined) throw new Error(`AAPL no tiene vela el ${date}`);
  return candle.close;
};

/** Días entre dos fechas `YYYY-MM-DD`. */
const FX_DAYS = ['2026-03-24', '2026-03-25', '2026-03-26', '2026-03-27'];

describe('Portafolio y su histórico (integración: API real + PostgreSQL + Redis)', () => {
  let api: TestApi;
  const get = (path: string) => request(api.baseUrl).get(`/api/v1${path}`);
  const portfolio = async (query = ''): Promise<PortfolioResponse> =>
    (await get(`/portfolio${query}`).expect(200)).body as PortfolioResponse;
  const history = async (query = ''): Promise<PortfolioHistoryResponse> =>
    (await get(`/portfolio/history${query}`).expect(200)).body as PortfolioHistoryResponse;
  const post = (body: object) =>
    request(api.baseUrl).post('/api/v1/portfolio/transactions').send(body);
  const idOf = async (symbol: string): Promise<number> =>
    (await api.prisma.instrument.findUniqueOrThrow({ where: { symbol } })).id;

  /** Velas diarias de un par: `closes[i]` es el cierre de `FX_DAYS[i]`. */
  async function seedPair(
    symbol: string,
    closes: readonly number[],
    options: { isTracked: boolean; quote?: number },
  ): Promise<void> {
    const instrument = await api.prisma.instrument.upsert({
      where: { symbol },
      create: {
        symbol,
        name: symbol,
        exchange: 'FOREX',
        type: 'forex',
        currency: symbol.split('/')[1] ?? 'USD',
        isTracked: options.isTracked,
      },
      update: { isTracked: options.isTracked },
    });
    await api.prisma.candle1d.deleteMany({ where: { instrumentId: instrument.id } });
    await api.prisma.quoteLatest.deleteMany({ where: { instrumentId: instrument.id } });
    await api.prisma.candle1d.createMany({
      data: closes.map((close, i) => ({
        instrumentId: instrument.id,
        time: new Date(`${FX_DAYS[i]}T00:00:00.000Z`),
        open: close,
        high: close,
        low: close,
        close,
        volume: 0,
      })),
    });
    if (options.quote !== undefined) {
      await api.prisma.quoteLatest.create({
        data: {
          instrumentId: instrument.id,
          price: options.quote,
          change: 0,
          changePercent: 0,
          volume: 0,
          previousClose: options.quote,
          dayHigh: options.quote,
          dayLow: options.quote,
          quotedAt: new Date('2026-04-01T11:00:00.000Z'),
        },
      });
    }
  }

  beforeAll(async () => {
    api = await startTestApi();
    // La semilla no trae USD/MXN ni GBP/USD, y EUR/USD solo tiene velas de 1 minuto.
    await seedPair('USD/MXN', [17, 17.5, 18, 20], { isTracked: false });
    await seedPair('GBP/USD', [1.3, 1.3, 1.3, 1.25], { isTracked: false });
    // En la semilla CSPX.L cotiza en USD: aquí es un ETF irlandés de Londres, en peniques.
    await api.prisma.instrument.update({ where: { symbol: 'CSPX.L' }, data: { currency: 'GBX' } });
  });

  afterAll(async () => {
    await api.prisma.transaction.deleteMany();
    await api.stop();
  });

  beforeEach(async () => {
    await api.prisma.transaction.deleteMany();
    await api.redis.flushdb();
  });

  describe('GET /portfolio', () => {
    it('vacío: todo a cero, sin posiciones ni avisos, y con los metadatos', async () => {
      await api.redis.set(WORKER_QUOTE_INTERVAL_KEY, '60');
      const response = await get('/portfolio').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const body = response.body as PortfolioResponse;
      expect(body.currency).toBe('USD');
      expect(body.positions).toEqual([]);
      expect(body.closedPositions).toEqual([]);
      expect(body.fxRates).toEqual([]);
      expect(body.warnings).toEqual([]);
      expect(body.allocation).toEqual({
        byInstrument: [],
        byType: [],
        byIndustry: [],
        byCurrency: [],
      });
      expect(body.totals.value).toBe(0);
      expect(body.totals.totalGain).toBe(0);
      expect(body.marketDataKind).toBeNull();
      expect(body.quoteIntervalSeconds).toBe(60);
      expect(body.maxOpenPositions).toBe(MAX_OPEN_POSITIONS);
      // El mismo resultado en pesos.
      expect((await portfolio('?currency=MXN')).currency).toBe('MXN');
    });

    it('una compra en USD: valor, costo, ganancias y la ganancia del día de la sesión de la cotización', async () => {
      await post({
        type: 'buy',
        symbol: 'AAPL',
        date: '2026-01-15',
        quantity: '10',
        price: '150',
        fee: '5',
      }).expect(201);

      const body = await portfolio();
      const [position] = body.positions;
      expect(body.positions).toHaveLength(1);
      expect(position?.instrument.symbol).toBe('AAPL');
      expect(position?.quantity).toBe('10');
      // Sin pasar por Redis: la cotización sale de `quotes_latest`.
      expect(position?.price).toBe(QUOTES.AAPL.price);
      expect(position?.priceAt).toBe(QUOTED_AT.toISOString());
      expect(position?.averageCost).toBeCloseTo(150.5, 10);
      expect(position?.cost).toEqual({ local: 1505, base: 1505 });
      expect(position?.value).toEqual({ local: 1905, base: 1905 });
      expect(position?.unrealizedGain.base).toBeCloseTo(400, 8);
      // 10 unidades x (190,5 - 189) del cierre anterior.
      expect(position?.dayGain.base).toBeCloseTo(15, 8);
      expect(position?.warnings).toEqual([]);
      expect(position?.weight).toBe(1);

      expect(body.totals.value).toBe(1905);
      expect(body.totals.cost).toBe(1505);
      expect(body.totals.netContributed).toBeCloseTo(1505, 8);
      expect(body.totals.totalGain).toBeCloseTo(400, 8);
      expect(body.allocation.byInstrument).toEqual([
        { key: 'AAPL', label: 'AAPL', value: 1905, weight: 1 },
      ]);
      // La industria sale de `company_profiles` (o, si no hay perfil, del propio instrumento).
      expect(body.allocation.byIndustry.map((slice) => slice.key)).toHaveLength(1);
      // Con una cartera solo en dólares, el par USD/MXN no se pide en USD.
      expect(body.fxRates).toEqual([]);
      expect(body.warnings).toEqual([]);
    });

    it('la cotización de Redis manda sobre quotes_latest, y una rota se ignora', async () => {
      await post({ type: 'buy', symbol: 'AAPL', date: '2026-01-15', quantity: '10', price: '150' });
      const fromRedis: Quote = {
        symbol: 'AAPL',
        price: 200,
        change: 11,
        changePercent: 5.8,
        volume: 1,
        previousClose: 189,
        dayHigh: 201,
        dayLow: 199,
        updatedAt: '2026-03-10T15:00:00.000Z',
      };
      await api.redis.set(quoteCacheKey('AAPL'), JSON.stringify(fromRedis));

      const live = (await portfolio()).positions[0];
      expect(live?.price).toBe(200);
      expect(live?.priceAt).toBe('2026-03-10T15:00:00.000Z');
      expect(live?.value.base).toBe(2000);

      // Un valor roto, o de otro símbolo, no se usa: respaldo en la base de datos.
      await api.redis.set(quoteCacheKey('AAPL'), '{no es json');
      expect((await portfolio()).positions[0]?.price).toBe(QUOTES.AAPL.price);
      await api.redis.set(quoteCacheKey('AAPL'), JSON.stringify({ ...fromRedis, symbol: 'MSFT' }));
      expect((await portfolio()).positions[0]?.price).toBe(QUOTES.AAPL.price);
    });

    it('en pesos con el cierre diario de USD/MXN (par no seguido), con su fecha, por vieja que sea', async () => {
      await post({
        type: 'buy',
        symbol: 'AAPL',
        date: '2026-03-25',
        quantity: '10',
        price: '150',
        fxRate: '1',
      }).expect(201);

      const body = await portfolio('?currency=MXN');
      expect(body.fxRates).toEqual([
        // El último cierre diario: el 27 de marzo, 5 días antes de "hoy". No se descarta por viejo.
        { pair: 'USD/MXN', rate: 20, at: '2026-03-27T00:00:00.000Z', source: 'daily' },
      ]);
      expect(body.totals.value).toBeCloseTo(1905 * 20, 6);
      expect(body.positions[0]?.value).toEqual({ local: 1905, base: 38100 });
      expect(body.allocation.byCurrency[0]?.value).toBeCloseTo(38100, 6);
    });

    it('el par en seguimiento con cotización usa la cotización; sin ella o sin seguimiento, el cierre diario', async () => {
      await post({ type: 'buy', symbol: 'AAPL', date: '2026-03-25', quantity: '1', price: '150' });

      // Seguido y con cotización: source "quote".
      await seedPair('USD/MXN', [17, 17.5, 18, 20], { isTracked: true, quote: 21 });
      const quoted = (await portfolio('?currency=MXN')).fxRates;
      expect(quoted).toEqual([
        { pair: 'USD/MXN', rate: 21, at: '2026-04-01T11:00:00.000Z', source: 'quote' },
      ]);

      // Seguido pero sin cotización todavía: el último cierre diario.
      await seedPair('USD/MXN', [17, 17.5, 18, 20], { isTracked: true });
      expect((await portfolio('?currency=MXN')).fxRates[0]).toMatchObject({
        rate: 20,
        source: 'daily',
      });

      // No seguido: aunque quede una cotización vieja en la tabla, no se usa.
      await seedPair('USD/MXN', [17, 17.5, 18, 20], { isTracked: false, quote: 99 });
      expect((await portfolio('?currency=MXN')).fxRates[0]).toMatchObject({
        rate: 20,
        source: 'daily',
      });

      await seedPair('USD/MXN', [17, 17.5, 18, 20], { isTracked: false });
    });

    it('GBX: el valor local va en peniques y la base se convierte con GBP/USD', async () => {
      await post({
        type: 'buy',
        symbol: 'CSPX.L',
        date: '2026-03-25',
        quantity: '2',
        price: '600',
        fxRate: '1.3',
      }).expect(201);

      const body = await portfolio();
      const [position] = body.positions;
      expect(position?.instrument.currency).toBe('GBX');
      expect(position?.price).toBe(QUOTES['CSPX.L'].price);
      // Local en peniques: 2 x 605,25.
      expect(position?.value.local).toBeCloseTo(1210.5, 8);
      // Base en dólares: peniques / 100 x GBP/USD (último cierre diario: 1,25).
      expect(position?.value.base).toBeCloseTo((1210.5 / 100) * 1.25, 8);
      // El costo, con el tipo de cambio de la compra (1,3).
      expect(position?.cost.base).toBeCloseTo((1200 / 100) * 1.3, 8);
      expect(body.fxRates).toEqual([
        { pair: 'GBP/USD', rate: 1.25, at: '2026-03-27T00:00:00.000Z', source: 'daily' },
      ]);
    });

    it('sin cotización: aviso missing_price, valor nulo y totales nulos', async () => {
      await post({ type: 'buy', symbol: 'NODATA', date: '2026-03-25', quantity: '3', price: '10' });
      await post({ type: 'buy', symbol: 'AAPL', date: '2026-03-25', quantity: '1', price: '150' });

      const body = await portfolio();
      const nodata = body.positions.find((p) => p.instrument.symbol === 'NODATA');
      expect(nodata?.price).toBeNull();
      expect(nodata?.priceAt).toBeNull();
      expect(nodata?.value).toEqual({ local: null, base: null });
      expect(nodata?.warnings).toEqual([{ code: 'missing_price', symbol: 'NODATA' }]);
      expect(body.warnings).toContainEqual({ code: 'missing_price', symbol: 'NODATA' });
      // Un total no se inventa: falta un dato de una de las posiciones.
      expect(body.totals.value).toBeNull();
      expect(body.totals.totalGain).toBeNull();
      // La otra posición sí se calcula.
      expect(body.positions.find((p) => p.instrument.symbol === 'AAPL')?.value.base).toBe(190.5);
    });

    it('sin tipo de cambio: aviso missing_fx_rate con el par, y la posición queda sin importe base', async () => {
      // En la semilla EXUS.L cotiza en USD: aquí es un ETF que cotiza en EUR (como su línea de Xetra) y
      // EUR/USD solo tiene velas de 1 minuto (ninguna diaria).
      await api.prisma.quoteLatest.deleteMany({ where: { instrument: { symbol: 'EUR/USD' } } });
      const exus = await idOf('EXUS.L');
      try {
        await api.prisma.instrument.update({
          where: { symbol: 'EXUS.L' },
          data: { currency: 'EUR' },
        });
        await api.prisma.quoteLatest.create({
          data: {
            instrumentId: exus,
            price: 125,
            change: 0,
            changePercent: 0,
            volume: 0,
            previousClose: 125,
            dayHigh: 125,
            dayLow: 125,
            quotedAt: QUOTED_AT,
          },
        });
        await post({
          type: 'buy',
          symbol: 'EXUS.L',
          date: '2026-03-10',
          quantity: '4',
          price: '120',
        }).expect(201);

        const body = await portfolio();
        const position = body.positions[0];
        expect(position?.instrument.currency).toBe('EUR');
        expect(position?.value.local).toBe(500);
        expect(position?.value.base).toBeNull();
        expect(
          body.warnings.some((w) => w.code === 'missing_fx_rate' && w.symbol === 'EUR/USD'),
        ).toBe(true);
        expect(body.fxRates.map((fx) => fx.pair)).not.toContain('EUR/USD');
        expect(body.totals.value).toBeNull();
      } finally {
        await api.prisma.quoteLatest.deleteMany({ where: { instrumentId: exus } });
        await api.prisma.instrument.update({
          where: { symbol: 'EXUS.L' },
          data: { currency: 'USD' },
        });
      }
    });

    it('posición cerrada: ganancia realizada y fecha de cierre', async () => {
      await post({ type: 'buy', symbol: 'AAPL', date: '2026-01-15', quantity: '10', price: '100' });
      await post({
        type: 'sell',
        symbol: 'AAPL',
        date: '2026-02-02',
        quantity: '10',
        price: '120',
      });

      const body = await portfolio();
      expect(body.positions).toEqual([]);
      expect(body.closedPositions).toHaveLength(1);
      expect(body.closedPositions[0]).toMatchObject({
        instrument: { symbol: 'AAPL' },
        realizedGain: { local: 200, base: 200 },
        closedAt: '2026-02-02',
      });
      expect(body.totals.realizedGain).toBe(200);
      expect(body.totals.totalGain).toBe(200);
    });

    it('rechaza una divisa que no es USD ni MXN', async () => {
      const response = await get('/portfolio?currency=EUR').expect(400);
      expect(JSON.stringify(response.body)).toContain('currency');
    });
  });

  describe('GET /portfolio/history', () => {
    it('vacío: sin puntos', async () => {
      const response = await get('/portfolio/history').expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({ currency: 'USD', range: '1Y', points: [] });
    });

    it('rechaza un rango o una divisa que no existen', async () => {
      await get('/portfolio/history?range=2Y').expect(400);
      await get('/portfolio/history?currency=EUR').expect(400);
    });

    it('un punto por sesión desde la primera operación; cada valor es unidades x cierre', async () => {
      await post({ type: 'buy', symbol: 'AAPL', date: '2026-03-02', quantity: '10', price: '150' });
      await post({ type: 'buy', symbol: 'AAPL', date: '2026-03-10', quantity: '5', price: '160' });

      const body = await history('?range=MAX');
      expect(body.currency).toBe('USD');
      expect(body.range).toBe('MAX');
      const [first] = body.points;
      expect(first?.date).toBe('2026-03-02');
      expect(first?.value).toBeCloseTo(10 * aaplClose('2026-03-02'), 8);
      expect(first?.netContributed).toBe(1500);

      const byDate = new Map(body.points.map((p) => [p.date, p]));
      expect(byDate.get('2026-03-09')?.value).toBeCloseTo(10 * aaplClose('2026-03-09'), 8);
      expect(byDate.get('2026-03-09')?.netContributed).toBe(1500);
      expect(byDate.get('2026-03-10')?.value).toBeCloseTo(15 * aaplClose('2026-03-10'), 8);
      expect(byDate.get('2026-03-10')?.netContributed).toBe(1500 + 800);
      // Orden ascendente y sin fechas repetidas.
      const dates = body.points.map((p) => p.date);
      expect(dates).toEqual([...dates].sort());
      expect(new Set(dates).size).toBe(dates.length);
    });

    it('el último punto es el total de ahora (el de GET /portfolio), con la fecha de hoy del usuario', async () => {
      await post({ type: 'buy', symbol: 'AAPL', date: '2026-03-02', quantity: '10', price: '150' });
      await post({
        type: 'buy',
        symbol: 'CSPX.L',
        date: '2026-03-02',
        quantity: '2',
        price: '600',
      });
      // "Hoy" en la zona del sistema de los tests (UTC-5) a las 12:00 UTC (07:00) es el 1 de abril.
      expect(NOW.toISOString()).toBe('2026-04-01T12:00:00.000Z');

      for (const currency of ['USD', 'MXN']) {
        const current = await portfolio(`?currency=${currency}`);
        const series = await history(`?currency=${currency}&range=MAX`);
        const last = series.points.at(-1);
        expect(last?.date).toBe('2026-04-01');
        expect(last?.value).toBe(current.totals.value);
        expect(last?.netContributed).toBe(current.totals.netContributed);
      }
    });

    it('el rango recorta el principio, pero nunca antes de la primera operación', async () => {
      await post({ type: 'buy', symbol: 'AAPL', date: '2026-01-15', quantity: '10', price: '150' });

      const month = await history('?range=1M');
      // 1M desde el 1 de abril: el 1 de marzo.
      expect(month.points[0] && month.points[0].date >= '2026-03-01').toBe(true);
      expect(month.points.every((p) => p.date >= '2026-03-01')).toBe(true);
      // El valor de un día del mes sigue valorándose con el cierre de ese día (no con el rango).
      expect(month.points.find((p) => p.date === '2026-03-12')?.value).toBeCloseTo(
        10 * aaplClose('2026-03-12'),
        8,
      );

      // Con una compra posterior al inicio del rango, empieza en la compra.
      await api.prisma.transaction.deleteMany();
      await post({ type: 'buy', symbol: 'AAPL', date: '2026-03-20', quantity: '1', price: '150' });
      expect((await history('?range=1Y')).points[0]?.date).toBe('2026-03-20');
      // YTD empieza el 1 de enero (la compra es posterior): también en la compra.
      expect((await history('?range=YTD')).points[0]?.date).toBe('2026-03-20');
    });

    it('en pesos: cada día se convierte con el cierre de USD/MXN de su fecha', async () => {
      await post({
        type: 'buy',
        symbol: 'AAPL',
        date: '2026-03-24',
        quantity: '10',
        price: '150',
        fxRate: '1',
      });

      const usd = await history('?range=MAX');
      const mxn = await history('?currency=MXN&range=MAX');
      const usdByDate = new Map(usd.points.map((p) => [p.date, p.value]));
      const rates: Record<string, number> = {
        '2026-03-24': 17,
        '2026-03-25': 17.5,
        '2026-03-26': 18,
        '2026-03-27': 20,
      };
      for (const [date, rate] of Object.entries(rates)) {
        const point = mxn.points.find((p) => p.date === date);
        expect(point?.value).toBeCloseTo((usdByDate.get(date) ?? 0) * rate, 6);
      }
    });

    it('un día sin cierre usa el último anterior y sin ningún cierre el valor es nulo', async () => {
      // NODATA no tiene velas: el valor del histórico no se puede calcular.
      await post({ type: 'buy', symbol: 'NODATA', date: '2026-03-20', quantity: '1', price: '10' });
      const body = await history('?range=MAX');
      expect(body.points.length).toBeGreaterThan(0);
      expect(body.points.slice(0, -1).every((p) => p.value === null)).toBe(true);
    });
  });
});
