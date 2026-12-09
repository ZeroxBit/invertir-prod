import { rsi } from '@invertir/indicators';
import type {
  ApiErrorBody,
  Candle,
  FundamentalsOverview,
  SavedScreen,
  ScreenerResponse,
  ScreenerRow,
  TechnicalAnalysis,
} from '@invertir/shared';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { TtlCache } from '../../src/common/ttl-cache';
import { InstrumentsRepository } from '../../src/instruments/instruments.repository';
import {
  DUPLICATE_NAME_ERROR,
  LIMIT_REACHED_ERROR,
} from '../../src/screener/saved-screens.service';
import { ScreenerService } from '../../src/screener/screener.service';
import { JPM_MARKET_CAP, AAPL_MARKET_CAP } from './fundamentals-seed';
import { startTestApi, type TestApi } from './harness';
import {
  AAPL_1D,
  CSPX_1D,
  NOW,
  PRVA_1D,
  PRVA_1M,
  PRVB_1D,
  QQQ_1D,
  QUOTED_AT,
  QUOTES,
  SPY_1D,
  SPY_OLD_1D,
  expectedStats,
} from './seed';
import { TEST_REDIS_DB, TEST_REDIS_URL } from './test-db';

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);
const closesOf = (candles: readonly Candle[]) => candles.map((candle) => candle.close);
const last = <T>(items: readonly T[]): T => items[items.length - 1] as T;
const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** Los 11 valores de la semilla con cotización o perfil (acciones y ETF activos). */
const SEED_UNIVERSE = [
  'AAPL',
  'CSPX.L',
  'DIA',
  'JPM',
  'MSFT',
  'NVDA',
  'QQQ',
  'SPY',
  'TSLA',
  'WMT',
  'XLK',
];
/** PRVA y PRVB (con velas provisionales) reciben cotización en `beforeAll`. */
const UNIVERSE = [...SEED_UNIVERSE, 'PRVA', 'PRVB'].sort();
/** Todo el universo en el orden por defecto (capitalización de mayor a menor; sin ella, por símbolo). */
const UNIVERSE_BY_CAP = [
  'AAPL',
  'JPM',
  ...UNIVERSE.filter((symbol) => symbol !== 'AAPL' && symbol !== 'JPM'),
];

describe('Filtro de acciones (integración: API real + PostgreSQL + Redis)', () => {
  let api: TestApi;

  const get = (path: string) => request(api.baseUrl).get(`/api/v1${path}`);
  const screener = async (query = ''): Promise<ScreenerResponse> =>
    (await get(`/screener${query}`).expect(200)).body as ScreenerResponse;
  const symbolsOf = (response: ScreenerResponse): string[] =>
    response.rows.map((row) => row.symbol);
  const rowOf = (response: ScreenerResponse, symbol: string): ScreenerRow => {
    const row = response.rows.find((candidate) => candidate.symbol === symbol);
    if (!row) throw new Error(`Falta ${symbol} en la respuesta`);
    return row;
  };
  const idOf = async (symbol: string): Promise<number> =>
    (await api.prisma.instrument.findUniqueOrThrow({ where: { symbol } })).id;
  /** El reloj de la API está fijo: la caché de 60 s no caduca sola, así que se vacía a mano. */
  const resetCache = () =>
    (api.app.get(ScreenerService) as unknown as { cache: TtlCache<unknown> }).cache.clear();
  const messagesOf = (body: unknown): string[] => {
    const { message } = body as ApiErrorBody;
    return Array.isArray(message) ? message : [message];
  };

  const cleanPersonal = async () => {
    await api.prisma.favorite.deleteMany();
    await api.prisma.transaction.deleteMany();
    await api.prisma.savedScreen.deleteMany();
  };

  beforeAll(async () => {
    api = await startTestApi();
    // PRVA (vela diaria provisional) y PRVB (con la vela real) tienen cotización para entrar en el filtro.
    for (const symbol of ['PRVA', 'PRVB']) {
      await api.prisma.quoteLatest.create({
        data: {
          instrumentId: await idOf(symbol),
          price: 200,
          change: 0,
          changePercent: 0,
          volume: 1000,
          previousClose: 200,
          dayHigh: 200,
          dayLow: 200,
          quotedAt: QUOTED_AT,
        },
      });
    }
    // CSPX.L es un ETF irlandés (solo cierre diario): una vela de 1 minuto posterior a su última
    // vela diaria NO debe convertirse en la vela de hoy.
    await api.prisma.candle1m.create({
      data: {
        instrumentId: await idOf('CSPX.L'),
        time: new Date('2026-03-30T14:30:00.000Z'),
        open: 999,
        high: 999,
        low: 999,
        close: 999,
        volume: 1,
      },
    });
  });

  afterAll(async () => {
    await cleanPersonal();
    await api.stop();
  });

  beforeEach(cleanPersonal);

  describe('el universo', () => {
    it('200 con el contrato completo y Cache-Control no-store', async () => {
      const response = await get('/screener').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      const body = response.body as ScreenerResponse;
      expect(Object.keys(body).sort()).toEqual(
        ['rows', 'truncated', 'universe', 'matched', 'missingData', 'options', 'pricesAsOf'].sort(),
      );
      expect(body).toMatchObject({
        truncated: false,
        universe: UNIVERSE.length,
        matched: UNIVERSE.length,
        missingData: 0,
        pricesAsOf: QUOTED_AT.toISOString(),
        options: {
          exchanges: ['LSE', 'NASDAQ', 'NYSE', 'NYSE ARCA'],
          industries: ['Technology'],
        },
      });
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

    it('solo acciones y ETF activos con cotización o con perfil (ni divisas, ni cripto, ni dados de baja)', async () => {
      const body = await screener();

      expect([...symbolsOf(body)].sort()).toEqual(UNIVERSE);
      for (const excluded of ['EUR/USD', 'BTC/USD', 'OLDA', 'AMZN', 'NODATA', 'EXUS.DE', 'FV01']) {
        expect(symbolsOf(body)).not.toContain(excluded);
      }
      expect(new Set(body.rows.map((row) => row.type))).toEqual(new Set(['stock', 'etf']));
    });

    it('un valor solo con perfil (JPM) y uno solo con cotización (NVDA) entran, con los datos que tienen', async () => {
      const body = await screener();

      expect(rowOf(body, 'JPM')).toMatchObject({
        type: 'stock',
        exchange: 'NYSE',
        currency: 'USD',
        price: null,
        changePercent: null,
        volume: null,
        quotedAt: null,
        marketCap: JPM_MARKET_CAP,
        high52w: null,
        sparkline: [],
        mine: false,
        stale: false,
      });
      expect(rowOf(body, 'NVDA')).toMatchObject({
        type: 'stock',
        price: QUOTES.NVDA.price,
        quotedAt: QUOTED_AT.toISOString(),
        marketCap: null,
        pe: null,
        industry: null,
      });
      // WMT: solo perfil, sin capitalización ni cotización ni velas: una fila casi vacía.
      expect(rowOf(body, 'WMT')).toMatchObject({ price: null, marketCap: null, pe: null });
    });

    it('dailyOnly: solo el ETF irlandés (CSPX.L) tiene cierre diario; el resto, intradía', async () => {
      const body = await screener();

      expect(body.rows.filter((row) => row.dailyOnly).map((row) => row.symbol)).toEqual(['CSPX.L']);
      expect(body.rows.filter((row) => !row.dailyOnly)).toHaveLength(UNIVERSE.length - 1);
      // Es el mismo criterio que la ficha: intraday false.
      const detail = (await get('/instruments/CSPX.L').expect(200)).body as { intraday: boolean };
      expect(detail.intraday).toBe(false);
      const aapl = (await get('/instruments/AAPL').expect(200)).body as { intraday: boolean };
      expect(aapl.intraday).toBe(true);
    });

    it('por defecto, por capitalización de mayor a menor y los que no la tienen al final, por símbolo', async () => {
      expect(symbolsOf(await screener())).toEqual([
        'AAPL',
        'JPM',
        'CSPX.L',
        'DIA',
        'MSFT',
        'NVDA',
        'PRVA',
        'PRVB',
        'QQQ',
        'SPY',
        'TSLA',
        'WMT',
        'XLK',
      ]);
    });
  });

  describe('cálculos', () => {
    it('AAPL: RSI, medias, rendimientos y 52 semanas coinciden con un cálculo aparte sobre sus velas', async () => {
      const row = rowOf(await screener(), 'AAPL');
      const closes = closesOf(AAPL_1D);
      const stats = expectedStats(AAPL_1D);
      const price = QUOTES.AAPL.price;

      expect(row.price).toBe(price);
      expect(row.rsi).toBeCloseTo(last(rsi(closes, 14)) as number, 8);
      expect(row.sma50).toBeCloseTo(mean(closes.slice(-50)), 8);
      expect(row.aboveSma50).toBe(price > mean(closes.slice(-50)));
      // Menos de 200 sesiones: sin media de 200, sin posición frente a ella.
      expect(row.sma200).toBeNull();
      expect(row.aboveSma200).toBeNull();
      expect(row.perf1m).toBeCloseTo(
        (last(closes) / (closes[closes.length - 22] as number) - 1) * 100,
        8,
      );
      // Con menos de 64 y 253 velas no hay rendimiento a 3 meses ni a 1 año.
      expect(closes.length).toBeLessThan(64);
      expect(row.perf3m).toBeNull();
      expect(row.perf1y).toBeNull();
      expect(row.high52w).toBe(stats?.fiftyTwoWeekHigh);
      expect(row.low52w).toBe(stats?.fiftyTwoWeekLow);
      expect(row.distanceFromHigh).toBeCloseTo(
        (price / (stats?.fiftyTwoWeekHigh as number) - 1) * 100,
        8,
      );
      expect(row.sparkline).toEqual(closes.slice(-30));
      expect(row.volume).toBe(QUOTES.AAPL.volume);
      expect(row.changePercent).toBe(QUOTES.AAPL.changePercent);
      expect(row.marketCap).toBe(AAPL_MARKET_CAP);
      expect(row.industry).toBe('Technology');
    });

    it.each([
      ['AAPL', '1d'],
      ['PRVA', '1d'],
      ['PRVB', '1d'],
      ['SPY', '1d'],
      ['CSPX.L', '1d'],
    ])(
      '%s: RSI(14) y medias de 50 y 200 son los de la página técnica (%s)',
      async (symbol, interval) => {
        const row = rowOf(await screener(), symbol);
        const technical = (
          await get(
            `/instruments/${encodeURIComponent(symbol)}/technical?interval=${interval}`,
          ).expect(200)
        ).body as TechnicalAnalysis;
        const average = (period: number) =>
          technical.movingAverages.find((candidate) => candidate.period === period)?.simple.value ??
          null;
        const technicalRsi =
          technical.oscillators.find((candidate) => candidate.id === 'rsi')?.value ?? null;

        // La página técnica redondea a 4 decimales; el filtro no redondea.
        expect(technicalRsi).not.toBeNull();
        expect(row.rsi).toBeCloseTo(technicalRsi as number, 3);
        for (const [period, value] of [
          [50, row.sma50],
          [200, row.sma200],
        ] as const) {
          const expected = average(period);
          if (expected === null) expect(value).toBeNull();
          else expect(value).toBeCloseTo(expected, 3);
        }
      },
    );

    it('P/E y rendimiento por dividendo son los de la pestaña Ratios de la ficha (AAPL con cotización, JPM sin ella)', async () => {
      const body = await screener();

      for (const symbol of ['AAPL', 'JPM']) {
        const overview = (await get(`/instruments/${symbol}/fundamentals`).expect(200))
          .body as FundamentalsOverview;
        const ratios = overview.ratios;
        expect(ratios?.pe).toBeGreaterThan(0);
        expect(rowOf(body, symbol).pe).toBeCloseTo(ratios?.pe as number, 8);
        // En la ficha el rendimiento es una fracción (0,0031); en el filtro, un porcentaje (0,31).
        expect(rowOf(body, symbol).dividendYield).toBeCloseTo(
          (ratios?.dividendYield as number) * 100,
          8,
        );
      }
      // JPM no tiene cotización: el precio de los ratios sale del perfil, y la fila no inventa un precio.
      expect(rowOf(body, 'JPM').price).toBeNull();
      // MSFT tiene estados y cotización; NVDA, ni estados ni perfil: sin ratios.
      expect(rowOf(body, 'MSFT').pe).not.toBeNull();
      expect(rowOf(body, 'NVDA').pe).toBeNull();
    });

    it('un ETF no tiene ratios ni capitalización ni industria', async () => {
      const body = await screener('?tipo=etf');

      for (const row of body.rows) {
        expect(row).toMatchObject({
          marketCap: null,
          pe: null,
          dividendYield: null,
          industry: null,
        });
      }
    });

    it('52 semanas: solo las velas de los 365 días anteriores (SPY tiene velas más antiguas que se descartan)', async () => {
      const row = rowOf(await screener(), 'SPY');
      const stats = expectedStats([...SPY_OLD_1D, ...SPY_1D]);

      expect(row.high52w).toBe(stats?.fiftyTwoWeekHigh);
      expect(row.low52w).toBe(stats?.fiftyTwoWeekLow);
      expect(Math.max(...SPY_OLD_1D.map((candle) => candle.high))).toBeGreaterThan(
        stats?.fiftyTwoWeekHigh as number,
      );
    });

    it('distanceFromHigh vale 0 (no positivo) cuando la cotización supera el máximo de las velas guardadas', async () => {
      const body = await screener();
      const qqq = rowOf(body, 'QQQ');

      expect(qqq.price).toBe(QUOTES.QQQ.price);
      expect(qqq.price).toBeGreaterThan(qqq.high52w as number);
      expect(qqq.distanceFromHigh).toBe(0);
      expect(Math.max(...QQQ_1D.map((candle) => candle.high))).toBe(qqq.high52w);
    });

    describe('la vela diaria de hoy (solo con velas de 1 minuto)', () => {
      it('un valor con intradía (PRVA) la usa: su último cierre es el de la última vela de 1 minuto', async () => {
        const row = rowOf(await screener(), 'PRVA');

        expect(row.sparkline).toHaveLength(30);
        expect(row.sparkline.slice(0, -1)).toEqual(closesOf(PRVA_1D).slice(-29));
        expect(last(row.sparkline)).toBe(last(PRVA_1M).close);
        // La ficha dice lo mismo.
        const candles = (await get('/instruments/PRVA/candles?interval=1d&limit=30').expect(200))
          .body as { candles: Candle[] };
        expect(row.sparkline).toEqual(closesOf(candles.candles));
      });

      it('si el worker ya escribió la vela real (PRVB), no se añade otra', async () => {
        const row = rowOf(await screener(), 'PRVB');

        expect(row.sparkline).toEqual(closesOf(PRVB_1D).slice(-30));
      });

      it('un ETF irlandés (CSPX.L, solo cierre diario) la ignora aunque haya velas de 1 minuto posteriores', async () => {
        const row = rowOf(await screener(), 'CSPX.L');

        expect(row.sparkline).toEqual(closesOf(CSPX_1D).slice(-30));
        expect(row.sparkline).not.toContain(999);
        // Y la ficha confirma que no tiene intradía.
        await get('/instruments/CSPX.L/candles?interval=1h').expect(400);
      });
    });
  });

  describe('filtros y orden', () => {
    it.each([
      ['tipo=etf', ['CSPX.L', 'DIA', 'QQQ', 'SPY', 'XLK']],
      ['tipo=accion&tipo=etf', UNIVERSE_BY_CAP],
      ['bolsa=LSE&bolsa=NYSE%20ARCA', ['CSPX.L', 'DIA', 'SPY', 'XLK']],
      ['industria=Technology', ['AAPL']],
      ['industria=Nada', []],
      ['cap_min=1000000', ['AAPL']],
      ['cap_max=900000', ['JPM']],
      ['pe_min=10&pe_max=25', ['JPM', 'MSFT']],
      ['div_min=1', ['JPM']],
      ['rsi_min=60', ['CSPX.L']],
      ['rsi_max=30', ['PRVA']],
      ['r1m_max=-10', ['AAPL', 'PRVA']],
      ['r1m_min=0', ['CSPX.L']],
      ['maximo_min=-5', ['AAPL', 'CSPX.L', 'QQQ', 'SPY']],
      ['maximo_min=0', ['CSPX.L', 'QQQ']],
      ['maximo_max=-10', ['NVDA', 'PRVA', 'PRVB']],
      ['maximo_min=-20&maximo_max=-5', ['NVDA', 'PRVA', 'PRVB']],
      ['maximo_max=0', ['AAPL', 'CSPX.L', 'NVDA', 'PRVA', 'PRVB', 'QQQ', 'SPY']],
      ['tipo=accion&maximo_min=-5', ['AAPL']],
      ['sma50=encima', ['AAPL']],
      ['sma50=debajo', []],
      ['sma200=encima', []],
      ['tipo=accion&cap_min=500000&pe_max=20', ['JPM']],
      ['tipo=etf&bolsa=NYSE%20ARCA&rsi_min=50', ['SPY']],
    ])('?%s', async (query, expected) => {
      expect(symbolsOf(await screener(`?${query}`))).toEqual(expected);
    });

    it('el dato que falta deja fuera al valor y se cuenta en missingData; matched y universe lo reflejan', async () => {
      const marketCap = await screener('?cap_min=1000000');
      expect(marketCap).toMatchObject({ universe: 13, matched: 1, missingData: 11 }); // JPM queda fuera por valor

      const pe = await screener('?pe_max=20');
      expect(symbolsOf(pe)).toEqual(['JPM']);
      expect(pe).toMatchObject({ matched: 1, missingData: 10 }); // solo AAPL, JPM y MSFT tienen P/E

      // Cerca de máximos: 4 cumplen, 3 están más lejos y 6 no tienen el dato (sin velas o sin precio).
      const nearHigh = await screener('?maximo_min=-5');
      expect(nearHigh).toMatchObject({ universe: 13, matched: 4, missingData: 6 });

      const sma = await screener('?sma50=debajo');
      expect(sma).toMatchObject({ rows: [], matched: 0, missingData: 12 });
    });

    it('los filtros no cambian el universo ni las opciones', async () => {
      const filtered = await screener('?tipo=etf&cap_min=1');
      const all = await screener();

      expect(filtered.universe).toBe(all.universe);
      expect(filtered.options).toEqual(all.options);
      expect(filtered.pricesAsOf).toBe(all.pricesAsOf);
    });

    it('orden por precio: los que no tienen precio, al final en las dos direcciones; los empates, por símbolo', async () => {
      expect(symbolsOf(await screener('?tipo=accion&orden=precio&dir=asc'))).toEqual([
        'NVDA',
        'AAPL',
        'PRVA',
        'PRVB',
        'TSLA',
        'MSFT',
        'JPM',
        'WMT',
      ]);
      expect(symbolsOf(await screener('?tipo=accion&orden=precio&dir=desc'))).toEqual([
        'MSFT',
        'TSLA',
        'PRVA',
        'PRVB',
        'AAPL',
        'NVDA',
        'JPM',
        'WMT',
      ]);
    });

    it('orden por distancia al máximo (de más cerca a más lejos) y por nombre', async () => {
      const byDistance = await screener('?orden=maximo&dir=desc');
      expect(symbolsOf(byDistance).slice(0, 4)).toEqual(['CSPX.L', 'QQQ', 'AAPL', 'SPY']);

      const byName = symbolsOf(await screener('?orden=nombre&dir=asc'));
      expect(byName).toHaveLength(13);
      const names = (await screener('?orden=nombre&dir=asc')).rows.map((row) =>
        row.name.toLowerCase(),
      );
      expect([...names].sort((a, b) => a.localeCompare(b))).toEqual(names);
    });

    it('«vista» es solo de la web: la API la acepta y la ignora', async () => {
      expect(await screener('?vista=tecnico&tipo=etf')).toEqual(await screener('?tipo=etf'));
    });

    it('el mismo filtro con la forma canónica de un filtro guardado devuelve lo mismo', async () => {
      const created = (
        await request(api.baseUrl)
          .post('/api/v1/screener/saved')
          .send({
            name: 'Mixto',
            params: 'orden=cap&pe_max=25&bolsa=NYSE&bolsa=NASDAQ&tipo=accion',
          })
          .expect(201)
      ).body as SavedScreen;

      expect(created.params).toBe('tipo=accion&bolsa=NASDAQ&bolsa=NYSE&pe_max=25');
      expect(await screener(`?${created.params}`)).toEqual(
        await screener('?orden=cap&pe_max=25&bolsa=NYSE&bolsa=NASDAQ&tipo=accion'),
      );
    });
  });

  describe('mis valores', () => {
    const addTransaction = async (
      symbol: string,
      type: 'buy' | 'sell',
      date: string,
      quantity: string,
    ) => {
      await api.prisma.transaction.create({
        data: {
          instrumentId: await idOf(symbol),
          type,
          tradeDate: day(date),
          quantity,
          price: '100',
        },
      });
    };

    it('sin favoritos ni posiciones, ningún valor es mío y ver=mios da una lista vacía', async () => {
      const all = await screener();
      expect(all.rows.every((row) => !row.mine)).toBe(true);
      const mine = await screener('?ver=mios');
      expect(mine.rows).toEqual([]);
      expect(mine.universe).toBe(UNIVERSE.length);
    });

    it('un favorito, una posición abierta y una cerrada: solo cuentan los dos primeros', async () => {
      await api.prisma.favorite.create({ data: { instrumentId: await idOf('AAPL'), position: 0 } });
      await addTransaction('MSFT', 'buy', '2026-03-02', '10');
      await addTransaction('NVDA', 'buy', '2026-03-02', '5');
      await addTransaction('NVDA', 'sell', '2026-03-10', '5');

      const mine = await screener('?ver=mios');
      const all = await screener();

      expect(symbolsOf(mine)).toEqual(['AAPL', 'MSFT']);
      expect(all.rows.filter((row) => row.mine).map((row) => row.symbol)).toEqual(['AAPL', 'MSFT']);
      expect(rowOf(all, 'NVDA').mine).toBe(false);
      expect(mine.matched).toBe(2);
    });

    it('un favorito que no está en el universo (EUR/USD) no añade nada', async () => {
      await api.prisma.favorite.create({
        data: { instrumentId: await idOf('EUR/USD'), position: 0 },
      });

      expect((await screener('?ver=mios')).rows).toEqual([]);
    });

    it('«mine» no se guarda en la caché del universo: cambia al instante sin vaciarla', async () => {
      expect((await screener('?ver=mios')).rows).toEqual([]);
      await api.prisma.favorite.create({ data: { instrumentId: await idOf('SPY'), position: 0 } });

      expect(symbolsOf(await screener('?ver=mios'))).toEqual(['SPY']);

      await api.prisma.favorite.deleteMany();
      expect((await screener('?ver=mios')).rows).toEqual([]);
    });

    it('se combina con los demás filtros', async () => {
      await api.prisma.favorite.create({ data: { instrumentId: await idOf('AAPL'), position: 0 } });
      await api.prisma.favorite.create({ data: { instrumentId: await idOf('SPY'), position: 1 } });

      expect(symbolsOf(await screener('?ver=mios&tipo=etf'))).toEqual(['SPY']);
      expect(symbolsOf(await screener('?ver=mios&pe_max=10'))).toEqual([]);
    });
  });

  describe('«viejo» (stale)', () => {
    const FRIDAY = new Date('2026-03-06T21:00:00.000Z');

    it('con el fin de semana en medio: la acción del viernes es vieja y el ETF irlandés (un día hábil de margen) no', async () => {
      // La semilla está toda en el lunes 9 (la sesión más reciente). DIA y CSPX.L, del viernes 6.
      const ids = [await idOf('DIA'), await idOf('CSPX.L')];
      await api.prisma.quoteLatest.updateMany({
        where: { instrumentId: { in: ids } },
        data: { quotedAt: FRIDAY },
      });
      resetCache();
      try {
        const body = await screener();

        expect(rowOf(body, 'DIA').stale).toBe(true);
        expect(rowOf(body, 'CSPX.L').stale).toBe(false);
        expect(rowOf(body, 'AAPL').stale).toBe(false);
        expect(body.pricesAsOf).toBe(QUOTED_AT.toISOString());
      } finally {
        await api.prisma.quoteLatest.updateMany({
          where: { instrumentId: { in: ids } },
          data: { quotedAt: QUOTED_AT },
        });
        resetCache();
      }
    });

    it('de un día de la semana anterior a la sesión más reciente, también el ETF irlandés es viejo', async () => {
      const id = await idOf('CSPX.L');
      await api.prisma.quoteLatest.update({
        where: { instrumentId: id },
        data: { quotedAt: new Date('2026-03-05T21:00:00.000Z') }, // jueves 5: dos días hábiles antes
      });
      resetCache();
      try {
        expect(rowOf(await screener(), 'CSPX.L').stale).toBe(true);
      } finally {
        await api.prisma.quoteLatest.update({
          where: { instrumentId: id },
          data: { quotedAt: QUOTED_AT },
        });
        resetCache();
      }
    });
  });

  describe('caché de 60 s', () => {
    it('un cambio en la base no se ve hasta que caduca la caché; «mine» y el filtro sí se aplican al momento', async () => {
      const id = await idOf('TSLA');
      const before = rowOf(await screener(), 'TSLA').price;
      expect(before).toBe(QUOTES.TSLA.price);

      await api.prisma.quoteLatest.update({
        where: { instrumentId: id },
        data: { price: before! + 10 },
      });
      try {
        // El reloj de la API no avanza: sigue la caché.
        expect(rowOf(await screener(), 'TSLA').price).toBe(before);
        expect(symbolsOf(await screener('?tipo=accion&orden=simbolo&dir=desc'))[0]).toBe('WMT');

        resetCache();
        expect(rowOf(await screener(), 'TSLA').price).toBe(before! + 10);
      } finally {
        await api.prisma.quoteLatest.update({
          where: { instrumentId: id },
          data: { price: before! },
        });
        resetCache();
      }
    });
  });

  describe('parámetros inválidos', () => {
    it.each([
      ['pe_min=abc', '«pe_min»: «abc» no es un número.'],
      ['pe_min=30&pe_max=10', '«pe_min»'],
      ['rsi_max=101', '«rsi_max»'],
      ['sma50=sube', '«sma50»: «sube»'],
      ['tipo=bono', '«tipo»: «bono»'],
      ['ver=todos', '«ver»: «todos»'],
      ['orden=nada', '«orden»: «nada»'],
      ['dir=arriba', '«dir»: «arriba»'],
      ['maximo_max=5', '«maximo_max»: 5 está fuera de los límites (de -100 a 0 %)'],
      ['maximo_min=-101', '«maximo_min»: -101 está fuera de los límites (de -100 a 0 %)'],
      ['limit=5', '«limit»: parámetro desconocido.'],
    ])('400 con ?%s, con el mensaje en español', async (query, message) => {
      const response = await get(`/screener?${query}`).expect(400);

      expect(messagesOf(response.body).some((candidate) => candidate.startsWith(message))).toBe(
        true,
      );
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('da todos los errores a la vez', async () => {
      const response = await get('/screener?pe_min=abc&rsi_max=200&nada=1').expect(400);

      expect(messagesOf(response.body)).toHaveLength(3);
    });
  });

  describe('filtros guardados', () => {
    const post = (body: unknown) =>
      request(api.baseUrl)
        .post('/api/v1/screener/saved')
        .send(body as object);
    const patch = (id: number | string, body: unknown) =>
      request(api.baseUrl)
        .patch(`/api/v1/screener/saved/${id}`)
        .send(body as object);
    const remove = (id: number | string) =>
      request(api.baseUrl).delete(`/api/v1/screener/saved/${id}`);
    const list = async (): Promise<SavedScreen[]> =>
      (await get('/screener/saved').expect(200)).body as SavedScreen[];
    const create = async (name: string, params = ''): Promise<SavedScreen> =>
      (await post({ name, params }).expect(201)).body as SavedScreen;

    it('sin filtros guardados, una lista vacía con no-store', async () => {
      const response = await get('/screener/saved').expect(200);

      expect(response.body).toEqual([]);
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it('crea (201) con el nombre recortado y los parámetros en forma canónica, y lo guarda en la base', async () => {
      const response = await post({
        name: '  Baratas ',
        params: '?orden=pe&pe_max=15&industria=B&industria=A&vista=tecnico&dir=desc',
      }).expect(201);

      expect(response.headers['cache-control']).toBe('no-store');
      const body = response.body as SavedScreen;
      expect(body).toEqual({
        id: expect.any(Number) as number,
        name: 'Baratas',
        params: 'industria=A&industria=B&pe_max=15&orden=pe&vista=tecnico',
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) as string,
        updatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) as string,
      });
      const stored = await api.prisma.savedScreen.findMany();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ id: body.id, name: 'Baratas', params: body.params });
      expect(await list()).toEqual([body]);
    });

    it('params vacío es el filtro por defecto', async () => {
      expect((await create('Todo', '')).params).toBe('');
      expect((await create('Por defecto', 'orden=cap&dir=desc')).params).toBe('');
    });

    it('lista por nombre, sin distinguir mayúsculas ni acentos (orden del español)', async () => {
      for (const name of ['zeta', 'Álamo', 'alfa', 'Beta', 'Ñu', 'Omega']) await create(name);

      expect((await list()).map((screen) => screen.name)).toEqual([
        'Álamo',
        'alfa',
        'Beta',
        'Ñu',
        'Omega',
        'zeta',
      ]);
    });

    it('un nombre repetido, sin distinguir mayúsculas y una vez recortado, es 409', async () => {
      await create('Baratas');

      for (const name of ['Baratas', 'baratas', 'BARATAS', '  bAratAs  ']) {
        const response = await post({ name, params: 'tipo=etf' }).expect(409);
        expect((response.body as ApiErrorBody).message).toBe(DUPLICATE_NAME_ERROR);
      }
      expect(await api.prisma.savedScreen.count()).toBe(1);
    });

    it('tope de 20: el 21 es 422 y, al borrar uno, vuelve a caber', async () => {
      const created: SavedScreen[] = [];
      for (let i = 1; i <= 20; i += 1)
        created.push(await create(`Filtro ${String(i).padStart(2, '0')}`));

      const full = await post({ name: 'Uno más', params: '' }).expect(422);
      expect((full.body as ApiErrorBody).message).toBe(LIMIT_REACHED_ERROR);
      expect(await api.prisma.savedScreen.count()).toBe(20);

      await remove((created[0] as SavedScreen).id).expect(204);
      await create('Uno más');
      expect(await api.prisma.savedScreen.count()).toBe(20);
    });

    it('con el tope alcanzado, repetir un nombre da el 422 del tope (se comprueba primero)', async () => {
      for (let i = 1; i <= 20; i += 1) await create(`F${i}`);

      const response = await post({ name: 'f1', params: '' }).expect(422);
      expect((response.body as ApiErrorBody).message).toBe(LIMIT_REACHED_ERROR);
    });

    it('peticiones simultáneas con el mismo nombre: solo una se guarda', async () => {
      const responses = await Promise.all(
        Array.from({ length: 6 }, () => post({ name: 'Igual', params: '' })),
      );

      expect(responses.map((response) => response.status).sort()).toEqual([
        201, 409, 409, 409, 409, 409,
      ]);
      expect(await api.prisma.savedScreen.count()).toBe(1);
    });

    it('peticiones simultáneas con 19 guardados: nunca se pasa de 20', async () => {
      for (let i = 1; i <= 19; i += 1) await create(`F${i}`);

      const responses = await Promise.all(
        Array.from({ length: 6 }, (_unused, i) => post({ name: `Nuevo ${i}`, params: '' })),
      );

      expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
      expect(responses.filter((response) => response.status === 422)).toHaveLength(5);
      expect(await api.prisma.savedScreen.count()).toBe(20);
    });

    describe('PATCH', () => {
      it('cambia solo el nombre, solo los parámetros o los dos, y actualiza updatedAt', async () => {
        const original = await create('Base', 'tipo=etf');
        await new Promise((resolve) => setTimeout(resolve, 20));

        const renamed = (await patch(original.id, { name: ' Renombrado ' }).expect(200))
          .body as SavedScreen;
        expect(renamed).toMatchObject({ id: original.id, name: 'Renombrado', params: 'tipo=etf' });
        expect(renamed.createdAt).toBe(original.createdAt);
        expect(Date.parse(renamed.updatedAt)).toBeGreaterThan(Date.parse(original.updatedAt));

        const reparamed = (
          await patch(original.id, { params: 'rsi_max=30&tipo=accion' }).expect(200)
        ).body as SavedScreen;
        expect(reparamed).toMatchObject({ name: 'Renombrado', params: 'tipo=accion&rsi_max=30' });

        const both = (await patch(original.id, { name: 'Ambos', params: '' }).expect(200))
          .body as SavedScreen;
        expect(both).toMatchObject({ name: 'Ambos', params: '' });
        expect(await list()).toEqual([both]);
      });

      it('cambiar solo la capitalización de su propio nombre es válido', async () => {
        const original = await create('baratas');

        const response = await patch(original.id, { name: 'BARATAS' }).expect(200);

        expect((response.body as SavedScreen).name).toBe('BARATAS');
      });

      it('un nombre que ya tiene OTRO filtro es 409', async () => {
        await create('Uno');
        const second = await create('Dos');

        const response = await patch(second.id, { name: 'uno' }).expect(409);

        expect((response.body as ApiErrorBody).message).toBe(DUPLICATE_NAME_ERROR);
        expect(
          (await api.prisma.savedScreen.findUniqueOrThrow({ where: { id: second.id } })).name,
        ).toBe('Dos');
      });

      it('sin name ni params, o con valores inválidos, es 400 y no cambia nada', async () => {
        const original = await create('Base', 'tipo=etf');

        const empty = await patch(original.id, {}).expect(400);
        expect(messagesOf(empty.body)).toEqual([
          'Indica name o params (o los dos) para cambiar el filtro',
        ]);
        await patch(original.id, { name: '   ' }).expect(400);
        await patch(original.id, { params: 'pe_min=abc' }).expect(400);
        await patch(original.id, { name: 'X', otro: 1 }).expect(400);

        expect(await list()).toEqual([original]);
      });

      it('404 si no existe y 400 si el id no es un número', async () => {
        const response = await patch(9999, { name: 'X' }).expect(404);
        expect((response.body as ApiErrorBody).message).toBe('No existe el filtro guardado 9999');
        await patch('abc', { name: 'X' }).expect(400);
        await patch(0, { name: 'X' }).expect(400);
      });
    });

    describe('DELETE', () => {
      it('204 sin cuerpo; después ya no está, y borrarlo otra vez es 404', async () => {
        const saved = await create('Temporal');
        await create('Otro');

        const response = await remove(saved.id).expect(204);
        expect(response.text).toBe('');
        expect((await list()).map((screen) => screen.name)).toEqual(['Otro']);

        const again = await remove(saved.id).expect(404);
        expect((again.body as ApiErrorBody).message).toBe(
          `No existe el filtro guardado ${saved.id}`,
        );
        await remove('abc').expect(400);
      });
    });

    describe('validación del POST', () => {
      it.each([
        [{}, ['name es obligatorio', 'params es obligatorio (puede ser un texto vacío)']],
        [{ name: '   ', params: '' }, ['name no puede estar vacío']],
        [{ name: 'a'.repeat(61), params: '' }, ['name admite como máximo 60 caracteres']],
        [
          { name: 'uno\ndos', params: '' },
          ['name no puede llevar saltos de línea ni otros caracteres de control'],
        ],
        [
          { name: 'X', params: 'pe_min=abc' },
          ['params no es válido: «pe_min»: «abc» no es un número.'],
        ],
        [
          { name: 'X', params: '', extra: 1 },
          ['La propiedad "extra" no es válida: usa name y params'],
        ],
      ])('400 con %j', async (body, messages) => {
        const response = await post(body).expect(400);

        expect(messagesOf(response.body)).toEqual(messages);
        expect(await api.prisma.savedScreen.count()).toBe(0);
      });

      it('un nombre de 60 caracteres (o de 60 emojis) es válido', async () => {
        await create('a'.repeat(60));
        await create('😀'.repeat(60));

        expect(await api.prisma.savedScreen.count()).toBe(2);
      });
    });
  });

  describe('findStatsMany', () => {
    it('da el mismo máximo y mínimo que findStats, valor a valor (y nada para los que no tienen velas)', async () => {
      const repository = api.app.get(InstrumentsRepository);
      const since = new Date(NOW.getTime() - 365 * 24 * 60 * 60 * 1000);
      const symbols = [
        'AAPL',
        'SPY',
        'QQQ',
        'NVDA',
        'CSPX.L',
        'PRVA',
        'TECH',
        'FLAT',
        'JPM',
        'WMT',
        'TSLA',
      ];
      const ids = await Promise.all(symbols.map(idOf));

      const many = await repository.findStatsMany(ids, since);

      for (const [index, symbol] of symbols.entries()) {
        const id = ids[index] as number;
        const single = await repository.findStats(id, since);
        if (single.sessions === 0) {
          expect(many.has(id), symbol).toBe(false);
        } else {
          expect(many.get(id), symbol).toEqual({ high: single.high, low: single.low });
        }
      }
      expect(many.get(ids[0] as number)?.high).toBe(expectedStats(AAPL_1D)?.fiftyTwoWeekHigh);
      expect(many.size).toBe(8);
      expect(await repository.findStatsMany([], since)).toEqual(new Map());
    });
  });

  describe('nunca publica en Redis', () => {
    it('ninguna petición del filtro ni de los filtros guardados escribe en los canales de la API', async () => {
      const received: string[] = [];
      const watcher = new Redis(TEST_REDIS_URL);
      watcher.on('pmessage', (_pattern, channel) => received.push(channel));
      await watcher.psubscribe(`*:db${TEST_REDIS_DB}`);
      try {
        resetCache();
        await screener();
        await screener('?ver=mios&tipo=etf');
        await get('/screener?pe_min=abc').expect(400);
        const saved = (
          await request(api.baseUrl)
            .post('/api/v1/screener/saved')
            .send({ name: 'R', params: '' })
            .expect(201)
        ).body as SavedScreen;
        await request(api.baseUrl)
          .patch(`/api/v1/screener/saved/${saved.id}`)
          .send({ name: 'R2' })
          .expect(200);
        await get('/screener/saved').expect(200);
        await request(api.baseUrl).delete(`/api/v1/screener/saved/${saved.id}`).expect(204);

        // Redis entrega en orden: cuando llega el aviso de control, todo lo anterior ya llegó.
        await api.redis.publish(`screener-control:db${TEST_REDIS_DB}`, 'fin');
        const deadline = Date.now() + 3000;
        while (!received.includes(`screener-control:db${TEST_REDIS_DB}`)) {
          if (Date.now() > deadline) throw new Error('Tiempo de espera agotado');
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(received).toEqual([`screener-control:db${TEST_REDIS_DB}`]);
      } finally {
        watcher.disconnect();
      }
    });
  });
});
