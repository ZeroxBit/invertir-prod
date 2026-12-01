import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  ApiErrorBody,
  Candle,
  CandlesResponse,
  InstrumentDetail,
  Quote,
  SearchResponse,
  Timeframe,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { CLOCK } from '../../src/common/clock';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  AAPL_1D,
  AAPL_1M,
  BTC_1D,
  CSPX_1D,
  EURUSD_1M,
  EURUSD_OPEN,
  NOW,
  PRVA_1D,
  PRVA_1M,
  PRVB_1D,
  PRVF_1D,
  PRVF_1M,
  PRVF_OPEN,
  PROVISIONAL_SESSION,
  QUOTED_AT,
  QUOTES,
  SESSION_MINUTES,
  SPY_1D,
  SUMMER_OPEN,
  WINTER_OPEN,
  assertTestDatabase,
  expectedStats,
  seedDatabase,
} from './seed';
import { TEST_DATABASE_TIMEZONE } from './test-db';

const MINUTE = 60;
const DAY = 24 * 60 * 60;
const WIDTH_SECONDS = { '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14_400 } as const;
const SESSION_SECONDS = SESSION_MINUTES * MINUTE;

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();

/** Velas ya sembradas cuyo inicio está en [from, to]. */
const between = (candles: readonly Candle[], from: number, to: number): Candle[] =>
  candles.filter((candle) => candle.time >= from && candle.time <= to);

/** Agrupa velas por bucket y calcula open, high, low, close y volume de cada grupo. */
function aggregate(candles: readonly Candle[], bucketOf: (time: number) => number): Candle[] {
  const groups = new Map<number, Candle[]>();
  for (const candle of candles) {
    const start = bucketOf(candle.time);
    groups.set(start, [...(groups.get(start) ?? []), candle]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([time, group]) => ({
      time,
      open: group[0]!.open,
      high: Math.max(...group.map((c) => c.high)),
      low: Math.min(...group.map((c) => c.low)),
      close: group[group.length - 1]!.close,
      volume: group.reduce((sum, c) => sum + c.volume, 0),
    }));
}

/** Bucket anclado a la apertura de la sesión (la de invierno o la de verano de los datos). */
const sessionBucket =
  (width: number) =>
  (time: number): number => {
    const open = time < SUMMER_OPEN ? WINTER_OPEN : SUMMER_OPEN;
    return open + Math.floor((time - open) / width) * width;
  };

/** Bucket en UTC (los anchos intradía dividen 24 horas, así que todos se alinean a las 00:00). */
const utcBucket =
  (width: number) =>
  (time: number): number =>
    Math.floor(time / width) * width;

/** Lunes (00:00 UTC) de la semana de una fecha. */
function weekStart(time: number): number {
  const date = new Date(time * 1000);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return (
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysSinceMonday) / 1000
  );
}

/** Día 1 (00:00 UTC) del mes de una fecha. */
function monthStart(time: number): number {
  const date = new Date(time * 1000);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
}

/** Hora y minuto en Nueva York de un instante (para comprobar que las velas abren a las 09:30). */
function newYorkClock(seconds: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(seconds * 1000));
}

describe('Instrumentos (integración: API real + PostgreSQL + TimescaleDB)', () => {
  let app: INestApplication;
  const get = (path: string) => request(app.getHttpServer()).get(path);

  const candlesOf = async (path: string): Promise<Candle[]> => {
    const response = await get(path).expect(200);
    return (response.body as CandlesResponse).candles;
  };
  const searchSymbols = async (query: string): Promise<string[]> => {
    const response = await get(`/api/v1/instruments/search?${query}`).expect(200);
    return (response.body as SearchResponse).results.map((result) => result.symbol);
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
  });

  afterAll(async () => {
    await app.close();
  });

  it('la base de datos de pruebas usa una zona horaria distinta de UTC', async () => {
    const [row] = await app.get(PrismaService).$queryRaw<
      { timezone: string }[]
    >`SELECT current_setting('TimeZone') AS timezone`;

    expect(row?.timezone).toBe(TEST_DATABASE_TIMEZONE);
  });

  describe('GET /instruments/search', () => {
    it('devuelve la forma de SearchResponse con micCode y Cache-Control público de 5 minutos', async () => {
      const response = await get('/api/v1/instruments/search?q=aapl').expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=300');
      expect((response.body as SearchResponse).results[0]).toEqual({
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        type: 'stock',
        currency: 'USD',
        micCode: 'XNGS',
      });
    });

    it('omite micCode en los instrumentos que no lo tienen', async () => {
      const response = await get('/api/v1/instruments/search?q=eur%2Fusd').expect(200);

      const [first] = (response.body as SearchResponse).results;
      expect(first).toEqual({
        symbol: 'EUR/USD',
        name: 'Euro / US Dollar',
        exchange: 'FOREX',
        type: 'forex',
        currency: 'USD',
      });
    });

    it('ordena: coincidencia exacta de símbolo, prefijo de símbolo y después similitud', async () => {
      // "aap": AAP es exacto; AAPL empieza por "aap"; APLE y otros solo se parecen.
      const symbols = await searchSymbols('q=aap');

      expect(symbols.slice(0, 2)).toEqual(['AAP', 'AAPL']);
    });

    it('un prefijo de símbolo va antes que una coincidencia con mayor similitud', async () => {
      // "apl": APLE es prefijo; ZAPL se llama exactamente "APL" (similitud 1,0) pero no es
      // prefijo; AAPL solo se parece (0,5).
      const symbols = await searchSymbols('q=apl');

      expect(symbols.slice(0, 3)).toEqual(['APLE', 'ZAPL', 'AAPL']);
    });

    it('busca también por nombre y ordena por similitud', async () => {
      const symbols = await searchSymbols('q=apple');

      expect(symbols[0]).toBe('AAPL'); // "Apple Inc." es el nombre más parecido
      expect(symbols).toEqual(expect.arrayContaining(['APLE', 'PEGY']));
    });

    describe('instrumentos seguidos (is_tracked)', () => {
      const similarityToVanguard = async (symbol: string): Promise<number> => {
        const [row] = await app.get(PrismaService).$queryRaw<{ similarity: number }[]>`
          SELECT similarity(name, 'vanguard') AS similarity FROM instruments WHERE symbol = ${symbol}`;
        return row?.similarity ?? Number.NaN;
      };

      it('la semilla reproduce el problema: los ETF Vanguard no seguidos se parecen MÁS a "vanguard" que el seguido', async () => {
        const tracked = await similarityToVanguard('VUAA.L');

        for (const symbol of ['VOO', 'VOOG', 'VDE', 'VPU', 'VB']) {
          expect(await similarityToVanguard(symbol)).toBeGreaterThan(tracked);
        }
      });

      it('"vanguard" devuelve primero el ETF seguido (VUAA.L), aunque tenga el nombre más largo', async () => {
        const symbols = await searchSymbols('q=vanguard');

        expect(symbols[0]).toBe('VUAA.L');
        // El resto, por similitud: nombres cortos primero.
        expect(symbols.slice(1)).toEqual(
          expect.arrayContaining(['VDE', 'VPU', 'VB', 'VOO', 'VOOG']),
        );
        expect(symbols).toHaveLength(6);
      });

      it('con limit=1 y con limit=3 el seguido sigue siendo el primero', async () => {
        expect(await searchSymbols('q=vanguard&limit=1')).toEqual(['VUAA.L']);
        expect((await searchSymbols('q=vanguard&limit=3'))[0]).toBe('VUAA.L');
      });

      it('sube también con el texto en mayúsculas o con espacios', async () => {
        expect((await searchSymbols('q=%20VANGUARD%20'))[0]).toBe('VUAA.L');
      });

      it('un seguido que no coincide con la búsqueda no aparece', async () => {
        const symbols = await searchSymbols('q=vanguard');

        expect(symbols).not.toContain('MSFT');
        expect(symbols).not.toContain('VDGM');
        expect(symbols).not.toContain('QZXLONGSYMBOLXXXX');
      });

      it('la coincidencia exacta de símbolo sigue primero aunque no esté seguida: "VOO" devuelve VOO', async () => {
        const symbols = await searchSymbols('q=VOO');

        expect(symbols[0]).toBe('VOO');
      });

      it('exacto, prefijo y después los seguidos relevantes: "voo" -> VOO, VOOG, VDGM', async () => {
        // VOO: símbolo exacto. VOOG: prefijo del símbolo. VDGM: seguido y su nombre contiene "voo".
        const symbols = await searchSymbols('q=voo');

        expect(symbols.slice(0, 3)).toEqual(['VOO', 'VOOG', 'VDGM']);
      });

      it('un seguido SIN relevancia (prefijo con símbolo largo y nombre sin relación) no sube', async () => {
        const symbols = await searchSymbols('q=qzx');

        expect(symbols).toEqual(['QZXA', 'QZXLONGSYMBOLXXXX']);
      });

      it('no cambia el orden de las búsquedas sin seguidos relevantes (exacto, prefijo y similitud)', async () => {
        expect((await searchSymbols('q=aap')).slice(0, 2)).toEqual(['AAP', 'AAPL']);
        expect((await searchSymbols('q=apl')).slice(0, 3)).toEqual(['APLE', 'ZAPL', 'AAPL']);
        expect((await searchSymbols('q=apple'))[0]).toBe('AAPL');
      });
    });

    it('no devuelve los instrumentos dados de baja', async () => {
      const symbols = await searchSymbols('q=apple');

      expect(symbols).not.toContain('OLDA');
      expect(await searchSymbols('q=olda')).toEqual([]);
    });

    it('no distingue mayúsculas ni espacios en los extremos', async () => {
      expect((await searchSymbols('q=%20aApL%20'))[0]).toBe('AAPL');
      expect((await searchSymbols('q=microsoft'))[0]).toBe('MSFT');
    });

    it('encuentra símbolos con barra, punto y sufijo de bolsa', async () => {
      expect((await searchSymbols('q=btc%2Fusd'))[0]).toBe('BTC/USD');
      expect((await searchSymbols('q=brk.b'))[0]).toBe('BRK.B');
      expect((await searchSymbols('q=cspx.l'))[0]).toBe('CSPX.L');
      expect((await searchSymbols('q=sxr8'))[0]).toBe('SXR8.DE');
    });

    it('incluye micCode de los ETF irlandeses', async () => {
      const response = await get('/api/v1/instruments/search?q=cspx').expect(200);

      expect((response.body as SearchResponse).results[0]).toMatchObject({
        symbol: 'CSPX.L',
        micCode: 'XLON',
        currency: 'USD',
      });
    });

    it('respeta limit', async () => {
      const response = await get('/api/v1/instruments/search?q=inc&limit=2').expect(200);

      expect((response.body as SearchResponse).results).toHaveLength(2);
    });

    it('devuelve una lista vacía sin coincidencias', async () => {
      const response = await get('/api/v1/instruments/search?q=zzzzqqq').expect(200);

      expect(response.body).toEqual({ results: [] });
    });

    it('no interpreta % ni _ como comodines', async () => {
      expect(await searchSymbols('q=%25')).toEqual([]);
      expect(await searchSymbols('q=_')).toEqual([]);
      expect(await searchSymbols('q=%25pl')).toEqual([]);
      expect(await searchSymbols('q=a_pl')).toEqual([]);
    });

    it('un intento de inyección SQL se trata como texto y no daña los datos', async () => {
      const attack = encodeURIComponent("'; DROP TABLE instruments; --");

      expect(await searchSymbols(`q=${attack}`)).toEqual([]);
      expect((await searchSymbols('q=aapl'))[0]).toBe('AAPL');
    });

    it('responde 400 si q falta o limit no es válido', async () => {
      await get('/api/v1/instruments/search').expect(400);
      await get('/api/v1/instruments/search?q=a&limit=0').expect(400);
      await get('/api/v1/instruments/search?q=a&limit=51').expect(400);
    });
  });

  describe('GET /instruments/:symbol', () => {
    it('devuelve la ficha de una acción con su cotización, intraday true y no-store', async () => {
      const response = await get('/api/v1/instruments/AAPL').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body as InstrumentDetail).toEqual({
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        type: 'stock',
        currency: 'USD',
        country: 'United States',
        sector: 'Technology',
        industry: 'Consumer Electronics',
        isin: 'US0378331005',
        micCode: 'XNGS',
        intraday: true,
        // AAPL no se sigue (is_tracked = false) pero conserva velas diarias.
        tracked: false,
        stats: expectedStats(AAPL_1D),
        quote: { symbol: 'AAPL', ...QUOTES.AAPL, updatedAt: QUOTED_AT.toISOString() },
      });
    });

    it('resuelve EUR%2FUSD (Express 5 decodifica la barra) y omite los campos vacíos', async () => {
      const response = await get('/api/v1/instruments/EUR%2FUSD').expect(200);

      expect(response.body as InstrumentDetail).toEqual({
        symbol: 'EUR/USD',
        name: 'Euro / US Dollar',
        exchange: 'FOREX',
        type: 'forex',
        currency: 'USD',
        intraday: true,
        tracked: true,
        stats: null, // sin velas diarias
        quote: { symbol: 'EUR/USD', ...QUOTES['EUR/USD'], updatedAt: QUOTED_AT.toISOString() },
      });
    });

    it('normaliza el símbolo: aapl, brk.b y eur%2fusd', async () => {
      expect(
        ((await get('/api/v1/instruments/aapl').expect(200)).body as InstrumentDetail).symbol,
      ).toBe('AAPL');
      expect(
        ((await get('/api/v1/instruments/brk.b').expect(200)).body as InstrumentDetail).symbol,
      ).toBe('BRK.B');
      expect(
        ((await get('/api/v1/instruments/eur%2fusd').expect(200)).body as InstrumentDetail).symbol,
      ).toBe('EUR/USD');
    });

    it('devuelve intraday false para CSPX.L', async () => {
      const response = await get('/api/v1/instruments/CSPX.L').expect(200);

      expect(response.body).toMatchObject({
        symbol: 'CSPX.L',
        intraday: false,
        micCode: 'XLON',
        isin: 'IE00B5BMR087',
        quote: { symbol: 'CSPX.L', price: 605.25 },
      });
    });

    it('devuelve quote null si todavía no hay cotización', async () => {
      const response = await get('/api/v1/instruments/SXR8.DE').expect(200);

      expect(response.body).toMatchObject({ symbol: 'SXR8.DE', intraday: false, quote: null });
    });

    describe('tracked y stats', () => {
      const detailOf = async (symbol: string) =>
        (await get(`/api/v1/instruments/${encodeURIComponent(symbol)}`).expect(200))
          .body as InstrumentDetail;

      it('tracked sale de is_tracked: true para los seguidos y false para el resto', async () => {
        expect((await detailOf('SPY')).tracked).toBe(true);
        expect((await detailOf('EUR/USD')).tracked).toBe(true);
        expect((await detailOf('CSPX.L')).tracked).toBe(true);
        expect((await detailOf('AAPL')).tracked).toBe(false);
        expect((await detailOf('SXR8.DE')).tracked).toBe(false);
        expect((await detailOf('NODATA')).tracked).toBe(false);
      });

      it('stats: máximo y mínimo de 52 semanas, volumen medio de 30 sesiones y nº de velas', async () => {
        const { stats } = await detailOf('AAPL');
        const expected = expectedStats(AAPL_1D);

        expect(stats).toEqual(expected);
        expect(stats?.sessions).toBe(AAPL_1D.length);
        expect(stats?.fiftyTwoWeekHigh).toBe(Math.max(...AAPL_1D.map((c) => c.high)));
        expect(stats?.fiftyTwoWeekLow).toBe(Math.min(...AAPL_1D.map((c) => c.low)));
        // Media de las ÚLTIMAS 30 sesiones, no de todas.
        const last30 = AAPL_1D.slice(-30);
        expect(stats?.averageVolume30d).toBeCloseTo(
          last30.reduce((sum, c) => sum + c.volume, 0) / 30,
          6,
        );
      });

      it('stats solo usa las velas de los últimos 365 días: la de hace más de un año no cuenta', async () => {
        const { stats } = await detailOf('SPY');

        expect(stats).toEqual(expectedStats(SPY_1D));
        expect(stats?.sessions).toBe(SPY_1D.length);
        expect(stats?.fiftyTwoWeekHigh).toBeLessThan(999);
        expect(stats?.fiftyTwoWeekLow).toBeGreaterThan(1);
      });

      it('stats con velas diarias de un ETF irlandés', async () => {
        const { stats } = await detailOf('CSPX.L');

        expect(stats).toEqual(expectedStats(CSPX_1D));
        expect(stats?.sessions).toBe(CSPX_1D.length);
      });

      it('averageVolume30d es null si todas las velas tienen volumen 0 (cripto y divisas)', async () => {
        const { stats } = await detailOf('BTC/USD');

        expect(stats).toEqual(expectedStats(BTC_1D));
        expect(stats?.averageVolume30d).toBeNull();
        expect(stats?.sessions).toBe(BTC_1D.length);
        expect(stats?.fiftyTwoWeekHigh).toBeGreaterThan(stats?.fiftyTwoWeekLow ?? Infinity);
      });

      it('stats es null si no hay velas diarias', async () => {
        expect((await detailOf('EUR/USD')).stats).toBeNull();
        expect((await detailOf('NODATA')).stats).toBeNull();
        expect((await detailOf('MSFT')).stats).toBeNull();
      });
    });

    it('también devuelve los instrumentos dados de baja (solo la búsqueda los oculta)', async () => {
      await get('/api/v1/instruments/OLDA').expect(200);
    });

    it('responde 404 si no existe y 400 si el símbolo no es válido', async () => {
      const notFound = await get('/api/v1/instruments/NOPE').expect(404);
      const invalid = await get('/api/v1/instruments/AA%24PL').expect(400);

      expect(notFound.body).toEqual({
        statusCode: 404,
        error: 'Not Found',
        message: 'No existe el instrumento NOPE',
      });
      expect((invalid.body as ApiErrorBody).statusCode).toBe(400);
    });
  });

  describe('GET /instruments/:symbol/quote', () => {
    it('devuelve la cotización con updatedAt en ISO y no-store', async () => {
      const response = await get('/api/v1/instruments/AAPL/quote').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body as Quote).toEqual({
        symbol: 'AAPL',
        ...QUOTES.AAPL,
        updatedAt: '2026-03-09T20:00:00.000Z',
      });
    });

    it('funciona con EUR%2FUSD', async () => {
      const response = await get('/api/v1/instruments/EUR%2FUSD/quote').expect(200);

      expect(response.body).toMatchObject({ symbol: 'EUR/USD', price: 1.0842 });
    });

    it('responde 404 si no hay cotización y 404 si el instrumento no existe', async () => {
      const noQuote = await get('/api/v1/instruments/SXR8.DE/quote').expect(404);
      await get('/api/v1/instruments/NOPE/quote').expect(404);

      expect((noQuote.body as ApiErrorBody).message).toBe('Todavía no hay cotización de SXR8.DE');
    });
  });

  describe('GET /instruments/:symbol/candles', () => {
    describe('1m y 1d (directas)', () => {
      it('1m: devuelve las velas guardadas en orden ascendente, con time en segundos Unix', async () => {
        const response = await get(
          '/api/v1/instruments/AAPL/candles?interval=1m&limit=5000',
        ).expect(200);

        expect(response.headers['cache-control']).toBe('public, max-age=30');
        const body = response.body as CandlesResponse;
        expect(body.symbol).toBe('AAPL');
        expect(body.interval).toBe('1m');
        expect(body.candles).toEqual(AAPL_1M);
        expect(body.candles[0]?.time).toBe(WINTER_OPEN);
      });

      it('1m: por defecto devuelve las ÚLTIMAS 500 velas, en orden ascendente', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1m');

        expect(candles).toHaveLength(500);
        expect(candles).toEqual(AAPL_1M.slice(-500));
      });

      it('1m: limit devuelve las últimas N del rango, no las primeras', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1m&limit=3');

        expect(candles).toEqual(AAPL_1M.slice(-3));
        expect(candles.map((c) => c.time)).toEqual(
          [...candles.map((c) => c.time)].sort((a, b) => a - b),
        );
      });

      it('1m: from y to incluyen los extremos', async () => {
        const from = WINTER_OPEN + 10 * MINUTE;
        const to = WINTER_OPEN + 19 * MINUTE;

        const candles = await candlesOf(
          `/api/v1/instruments/AAPL/candles?interval=1m&from=${iso(from)}&to=${iso(to)}`,
        );

        expect(candles).toHaveLength(10);
        expect(candles).toEqual(between(AAPL_1M, from, to));
      });

      it('1m: from y to aceptan fechas con desplazamiento y fechas sin hora', async () => {
        const encoded = encodeURIComponent('2026-03-06T09:30:00-05:00');
        const candles = await candlesOf(
          `/api/v1/instruments/AAPL/candles?interval=1m&from=${encoded}&to=2026-03-07&limit=5000`,
        );

        expect(candles).toEqual(AAPL_1M.slice(0, SESSION_MINUTES));
      });

      it('1m: un rango sin velas devuelve una lista vacía', async () => {
        const candles = await candlesOf(
          '/api/v1/instruments/AAPL/candles?interval=1m&from=2020-01-01&to=2020-01-02',
        );

        expect(candles).toEqual([]);
      });

      it('1d: devuelve las velas diarias con time a las 00:00 UTC', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1d&limit=5000');

        expect(candles).toEqual(AAPL_1D);
        expect(candles.every((candle) => candle.time % DAY === 0)).toBe(true);
      });

      it('1d: respeta from, to y limit', async () => {
        const candles = await candlesOf(
          '/api/v1/instruments/AAPL/candles?interval=1d&from=2026-02-01&to=2026-02-28&limit=5',
        );

        const february = AAPL_1D.filter(
          (c) => c.time >= Date.UTC(2026, 1, 1) / 1000 && c.time <= Date.UTC(2026, 1, 28) / 1000,
        );
        expect(candles).toEqual(february.slice(-5));
      });
    });

    describe('intradía calculado con time_bucket: acciones (alineado a las 09:30 de Nueva York)', () => {
      const widths = Object.keys(WIDTH_SECONDS) as (keyof typeof WIDTH_SECONDS)[];

      it.each(widths)(
        '%s: coincide con el cálculo de referencia en las dos sesiones',
        async (interval) => {
          const candles = await candlesOf(
            `/api/v1/instruments/AAPL/candles?interval=${interval}&limit=5000`,
          );

          expect(candles).toEqual(aggregate(AAPL_1M, sessionBucket(WIDTH_SECONDS[interval])));
        },
      );

      it('1h: las velas arrancan a las 09:30 de Nueva York en invierno (14:30 UTC) y en verano (13:30 UTC)', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1h&limit=5000');

        const winter = candles.filter((c) => c.time < SUMMER_OPEN);
        const summer = candles.filter((c) => c.time >= SUMMER_OPEN);
        expect(winter.map((c) => iso(c.time))).toEqual([
          '2026-03-06T14:30:00.000Z',
          '2026-03-06T15:30:00.000Z',
          '2026-03-06T16:30:00.000Z',
          '2026-03-06T17:30:00.000Z',
          '2026-03-06T18:30:00.000Z',
          '2026-03-06T19:30:00.000Z',
          '2026-03-06T20:30:00.000Z',
        ]);
        expect(summer.map((c) => iso(c.time))).toEqual([
          '2026-03-09T13:30:00.000Z',
          '2026-03-09T14:30:00.000Z',
          '2026-03-09T15:30:00.000Z',
          '2026-03-09T16:30:00.000Z',
          '2026-03-09T17:30:00.000Z',
          '2026-03-09T18:30:00.000Z',
          '2026-03-09T19:30:00.000Z',
        ]);
        expect(newYorkClock(winter[0]!.time)).toBe('09:30');
        expect(newYorkClock(summer[0]!.time)).toBe('09:30');
        expect(new Set(candles.map((c) => newYorkClock(c.time)))).toEqual(
          new Set(['09:30', '10:30', '11:30', '12:30', '13:30', '14:30', '15:30']),
        );
      });

      it('1h: la vela de las 15:30 dura 30 minutos (agrupa solo 30 velas de 1 minuto)', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1h&limit=5000');

        for (const open of [WINTER_OPEN, SUMMER_OPEN]) {
          const last = candles.find((c) => c.time === open + 6 * 3600);
          const lastMinutes = between(AAPL_1M, open + 6 * 3600, open + SESSION_SECONDS);
          expect(newYorkClock(open + 6 * 3600)).toBe('15:30');
          expect(lastMinutes).toHaveLength(30);
          expect(last).toEqual(aggregate(lastMinutes, () => open + 6 * 3600)[0]);
          expect(last?.volume).toBe(lastMinutes.reduce((sum, c) => sum + c.volume, 0));
        }
      });

      it('4h: la sesión se parte en 09:30-13:30 y 13:30-16:00', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=4h&limit=5000');

        expect(candles.map((c) => iso(c.time))).toEqual([
          '2026-03-06T14:30:00.000Z',
          '2026-03-06T18:30:00.000Z',
          '2026-03-09T13:30:00.000Z',
          '2026-03-09T17:30:00.000Z',
        ]);
        expect(candles.map((c) => newYorkClock(c.time))).toEqual([
          '09:30',
          '13:30',
          '09:30',
          '13:30',
        ]);
        // 240 velas de 1 minuto en la primera mitad y 150 en la segunda.
        const firstHalf = between(AAPL_1M, WINTER_OPEN, WINTER_OPEN + 4 * 3600 - 1);
        const secondHalf = between(AAPL_1M, WINTER_OPEN + 4 * 3600, WINTER_OPEN + SESSION_SECONDS);
        expect(firstHalf).toHaveLength(240);
        expect(secondHalf).toHaveLength(150);
        expect(candles[1]?.volume).toBe(secondHalf.reduce((sum, c) => sum + c.volume, 0));
      });

      it('5m: la primera vela es la de las 09:30 y cada sesión tiene 78', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=5m&limit=5000');

        expect(candles).toHaveLength(156);
        expect(candles[0]).toMatchObject({ time: WINTER_OPEN });
        expect(candles[78]).toMatchObject({ time: SUMMER_OPEN });
      });

      it('devuelve las velas en orden ascendente sin repetir ninguna', async () => {
        for (const interval of widths) {
          const times = (
            await candlesOf(`/api/v1/instruments/AAPL/candles?interval=${interval}&limit=5000`)
          ).map((c) => c.time);

          expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
        }
      });

      it('limit devuelve las ÚLTIMAS N velas agregadas, en orden ascendente', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1h&limit=3');

        expect(candles).toEqual(aggregate(AAPL_1M, sessionBucket(3600)).slice(-3));
        expect(candles.map((c) => iso(c.time))).toEqual([
          '2026-03-09T17:30:00.000Z',
          '2026-03-09T18:30:00.000Z',
          '2026-03-09T19:30:00.000Z',
        ]);
      });

      it('por defecto devuelve 500 velas como máximo', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=5m');

        expect(candles).toHaveLength(156);
      });

      it('from y to filtran por el inicio de la vela y los extremos salen completos', async () => {
        // from a las 15:00 UTC (10:00 en Nueva York, invierno) cae en medio de la vela de las 14:30:
        // esa vela empieza antes de from, así que no entra; la primera es la de las 15:30.
        // to a las 17:45 UTC cae en medio de la vela de las 16:30: sí entra, y entera.
        const from = WINTER_OPEN + 30 * MINUTE;
        const to = WINTER_OPEN + 195 * MINUTE;

        const candles = await candlesOf(
          `/api/v1/instruments/AAPL/candles?interval=1h&from=${iso(from)}&to=${iso(to)}`,
        );

        expect(candles.map((c) => iso(c.time))).toEqual([
          '2026-03-06T15:30:00.000Z',
          '2026-03-06T16:30:00.000Z',
          '2026-03-06T17:30:00.000Z',
        ]);
        const reference = aggregate(AAPL_1M, sessionBucket(3600));
        expect(candles).toEqual(reference.filter((c) => c.time >= from && c.time <= to));
        expect(candles[2]?.volume).toBe(
          between(AAPL_1M, WINTER_OPEN + 3 * 3600, WINTER_OPEN + 4 * 3600 - MINUTE).reduce(
            (sum, c) => sum + c.volume,
            0,
          ),
        );
      });

      it('from y to exactos en el inicio de una vela la incluyen', async () => {
        const open = SUMMER_OPEN + 3600;

        const candles = await candlesOf(
          `/api/v1/instruments/AAPL/candles?interval=1h&from=${iso(open)}&to=${iso(open)}`,
        );

        expect(candles.map((c) => c.time)).toEqual([open]);
      });

      it('un rango de una sola sesión devuelve solo las velas de esa sesión', async () => {
        const candles = await candlesOf(
          '/api/v1/instruments/AAPL/candles?interval=30m&from=2026-03-09&to=2026-03-09T23:59:59Z',
        );

        expect(candles).toHaveLength(13);
        expect(candles[0]?.time).toBe(SUMMER_OPEN);
        expect(candles).toEqual(
          aggregate(AAPL_1M, sessionBucket(1800)).filter((c) => c.time >= SUMMER_OPEN),
        );
      });
    });

    describe('intradía calculado con time_bucket: divisas (alineado a UTC)', () => {
      const widths = Object.keys(WIDTH_SECONDS) as (keyof typeof WIDTH_SECONDS)[];

      it.each(widths)('%s: coincide con el cálculo de referencia', async (interval) => {
        const candles = await candlesOf(
          `/api/v1/instruments/EUR%2FUSD/candles?interval=${interval}&limit=5000`,
        );

        expect(candles).toEqual(aggregate(EURUSD_1M, utcBucket(WIDTH_SECONDS[interval])));
      });

      it('4h: los buckets empiezan a las 00:00, 04:00, 08:00... UTC (no a las 09:30)', async () => {
        const candles = await candlesOf('/api/v1/instruments/EUR%2FUSD/candles?interval=4h');

        expect(candles.map((c) => iso(c.time))).toEqual([
          '2026-03-09T20:00:00.000Z',
          '2026-03-10T00:00:00.000Z',
          '2026-03-10T04:00:00.000Z',
        ]);
        // 120 velas (22:00-23:59), 240 (00:00-03:59) y 60 (04:00-04:59).
        expect(between(EURUSD_1M, EURUSD_OPEN, EURUSD_OPEN + 2 * 3600 - 1)).toHaveLength(120);
      });

      it('1h: los buckets caen en la hora en punto UTC y cruzan la medianoche', async () => {
        const candles = await candlesOf('/api/v1/instruments/EUR%2FUSD/candles?interval=1h');

        expect(candles).toHaveLength(7);
        expect(candles[0]?.time).toBe(EURUSD_OPEN);
        expect(candles.every((c) => c.time % 3600 === 0)).toBe(true);
      });

      it('1m directo y volumen 0 en divisas', async () => {
        const candles = await candlesOf(
          '/api/v1/instruments/EUR%2FUSD/candles?interval=1m&limit=5000',
        );

        expect(candles).toEqual(EURUSD_1M);
        expect(candles.every((c) => c.volume === 0)).toBe(true);
      });
    });

    describe('1w y 1M (time_bucket sobre candles_1d)', () => {
      it('1w: las velas semanales van fechadas el lunes a las 00:00 UTC', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1w&limit=5000');

        expect(candles).toEqual(aggregate(AAPL_1D, weekStart));
        for (const candle of candles) {
          const date = new Date(candle.time * 1000);
          expect(date.getUTCDay()).toBe(1);
          expect(candle.time % DAY).toBe(0);
        }
      });

      it('1w: la primera semana es la que empieza el lunes 29 de diciembre y solo tiene 1 vela (2 de enero)', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1w&limit=5000');

        expect(iso(candles[0]!.time)).toBe('2025-12-29T00:00:00.000Z');
        expect(candles[0]).toEqual(AAPL_1D[0] && { ...AAPL_1D[0], time: candles[0]!.time });
      });

      it('1M: las velas mensuales van fechadas el día 1 a las 00:00 UTC', async () => {
        const candles = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1M&limit=5000');

        expect(candles).toEqual(aggregate(AAPL_1D, monthStart));
        expect(candles.map((c) => iso(c.time))).toEqual([
          '2026-01-01T00:00:00.000Z',
          '2026-02-01T00:00:00.000Z',
          '2026-03-01T00:00:00.000Z',
        ]);
      });

      it('1M: respeta limit (las últimas) y el rango por el inicio de la vela', async () => {
        const last = await candlesOf('/api/v1/instruments/AAPL/candles?interval=1M&limit=2');
        const ranged = await candlesOf(
          '/api/v1/instruments/AAPL/candles?interval=1M&from=2026-02-01&to=2026-02-15',
        );

        expect(last.map((c) => iso(c.time))).toEqual([
          '2026-02-01T00:00:00.000Z',
          '2026-03-01T00:00:00.000Z',
        ]);
        // febrero entero, aunque to sea el día 15
        expect(ranged).toEqual(
          aggregate(AAPL_1D, monthStart).filter((c) => c.time === Date.UTC(2026, 1, 1) / 1000),
        );
      });

      it('1w: from en mitad de una semana la excluye y to en mitad de otra la incluye entera', async () => {
        // Semana del lunes 2026-02-02: from el miércoles 4 la deja fuera; to el miércoles 18 incluye
        // la semana del lunes 16 completa.
        const candles = await candlesOf(
          '/api/v1/instruments/AAPL/candles?interval=1w&from=2026-02-04&to=2026-02-18',
        );

        expect(candles.map((c) => iso(c.time))).toEqual([
          '2026-02-09T00:00:00.000Z',
          '2026-02-16T00:00:00.000Z',
        ]);
        const reference = aggregate(AAPL_1D, weekStart);
        expect(candles).toEqual(
          reference.filter(
            (c) => c.time >= Date.UTC(2026, 1, 9) / 1000 && c.time <= Date.UTC(2026, 1, 16) / 1000,
          ),
        );
      });

      it('CSPX.L (solo diarias) admite 1d, 1w y 1M', async () => {
        const daily = await candlesOf('/api/v1/instruments/CSPX.L/candles?interval=1d&limit=5000');
        const weekly = await candlesOf('/api/v1/instruments/CSPX.L/candles?interval=1w&limit=5000');
        const monthly = await candlesOf(
          '/api/v1/instruments/CSPX.L/candles?interval=1M&limit=5000',
        );

        expect(daily).toEqual(CSPX_1D);
        expect(weekly).toEqual(aggregate(CSPX_1D, weekStart));
        expect(monthly).toEqual(aggregate(CSPX_1D, monthStart));
        expect(monthly.map((c) => iso(c.time))).toEqual([
          '2026-02-01T00:00:00.000Z',
          '2026-03-01T00:00:00.000Z',
        ]);
      });
    });

    describe('vela diaria provisional de la sesión en curso (1d, 1w y 1M)', () => {
      const SESSION = PROVISIONAL_SESSION; // martes 14 de julio de 2026, 00:00 UTC
      const NEXT_DAY = SESSION + DAY;
      const daily = (symbol: string, query = '') =>
        candlesOf(
          `/api/v1/instruments/${encodeURIComponent(symbol)}/candles?interval=1d&limit=5000${query}`,
        );
      const lastOf = <T>(items: readonly T[]): T => items[items.length - 1] as T;

      /** La vela diaria que se espera de unas velas de 1 minuto: todas son de la misma sesión. */
      const sessionCandle = (minutes: readonly Candle[], time: number): Candle =>
        aggregate(minutes, () => time)[0] as Candle;

      it('1d: la última vela es la provisional, agregada de las velas de 1 minuto de la sesión', async () => {
        const candles = await daily('PRVA');

        expect(candles).toHaveLength(PRVA_1D.length + 1);
        expect(candles.slice(0, -1)).toEqual(PRVA_1D);
        expect(lastOf(candles)).toEqual(sessionCandle(PRVA_1M, SESSION));
      });

      it('la vela provisional tiene time = 00:00 UTC de la fecha de la sesión', async () => {
        const candles = await daily('PRVA');

        expect(iso(lastOf(candles).time)).toBe('2026-07-14T00:00:00.000Z');
        expect(candles.every((candle) => candle.time % DAY === 0)).toBe(true);
      });

      it('acciones: la sesión es la fecha de Nueva York, no la UTC (las velas de después del cierre cuentan)', async () => {
        // 20:00-20:10 ET del 14 son las 00:00-00:10 UTC del 15: su fecha UTC es el día siguiente.
        const candles = await daily('PRVA');
        const regular = PRVA_1M.slice(0, SESSION_MINUTES);
        const afterHours = PRVA_1M.slice(SESSION_MINUTES);

        expect(afterHours[0]?.time).toBe(NEXT_DAY);
        expect(candles.map((candle) => candle.time)).not.toContain(NEXT_DAY);
        const provisional = lastOf(candles);
        expect(provisional.volume).toBe(PRVA_1M.reduce((sum, candle) => sum + candle.volume, 0));
        expect(provisional.close).toBe(lastOf(afterHours).close);
        expect(provisional.volume).toBeGreaterThan(regular.reduce((sum, c) => sum + c.volume, 0));
      });

      it('con limit=1 devuelve solo la provisional', async () => {
        const candles = await candlesOf('/api/v1/instruments/PRVA/candles?interval=1d&limit=1');

        expect(candles).toEqual([sessionCandle(PRVA_1M, SESSION)]);
      });

      it('por defecto (500 velas) incluye la provisional como la más reciente', async () => {
        const candles = await candlesOf('/api/v1/instruments/PRVA/candles?interval=1d');

        expect(lastOf(candles).time).toBe(SESSION);
        expect(candles.map((candle) => candle.time)).toEqual(
          [...candles.map((candle) => candle.time)].sort((a, b) => a - b),
        );
      });

      it('respeta from y to: la provisional entra si su time está en el rango', async () => {
        expect(await daily('PRVA', '&from=2026-07-14')).toEqual([sessionCandle(PRVA_1M, SESSION)]);
        expect(await daily('PRVA', '&from=2026-07-14&to=2026-07-14')).toHaveLength(1);
        // `to` anterior a la sesión: solo velas guardadas.
        const before = await daily('PRVA', '&to=2026-07-13T23:59:59Z');
        expect(lastOf(before)).toEqual(lastOf(PRVA_1D));
        expect(before).toEqual(PRVA_1D);
        // `from` posterior a la sesión: nada.
        expect(await daily('PRVA', '&from=2026-07-15')).toEqual([]);
      });

      it('1w: la semana en curso incluye la provisional junto a las velas guardadas de esa semana', async () => {
        const weekly = await candlesOf('/api/v1/instruments/PRVA/candles?interval=1w&limit=5000');

        const reference = aggregate([...PRVA_1D, sessionCandle(PRVA_1M, SESSION)], weekStart);
        expect(weekly).toEqual(reference);
        const current = lastOf(weekly);
        expect(iso(current.time)).toBe('2026-07-13T00:00:00.000Z'); // lunes
        // El lunes (guardado) y el martes (provisional) están en la misma vela semanal.
        const monday = lastOf(PRVA_1D);
        const provisional = sessionCandle(PRVA_1M, SESSION);
        expect(current.open).toBe(monday.open);
        expect(current.close).toBe(provisional.close);
        expect(current.volume).toBe(monday.volume + provisional.volume);
      });

      it('1M: el mes en curso incluye la provisional', async () => {
        const monthly = await candlesOf('/api/v1/instruments/PRVA/candles?interval=1M&limit=5000');

        const reference = aggregate([...PRVA_1D, sessionCandle(PRVA_1M, SESSION)], monthStart);
        expect(monthly).toEqual(reference);
        const current = lastOf(monthly);
        expect(iso(current.time)).toBe('2026-07-01T00:00:00.000Z');
        expect(current.close).toBe(sessionCandle(PRVA_1M, SESSION).close);
      });

      it('1w y 1M con limit=1 y con from/to también la incluyen', async () => {
        const week = await candlesOf('/api/v1/instruments/PRVA/candles?interval=1w&limit=1');
        const month = await candlesOf('/api/v1/instruments/PRVA/candles?interval=1M&limit=1');
        const ranged = await candlesOf(
          '/api/v1/instruments/PRVA/candles?interval=1w&from=2026-07-13&to=2026-07-14',
        );

        const provisional = sessionCandle(PRVA_1M, SESSION);
        expect(week).toHaveLength(1);
        expect(week[0]?.close).toBe(provisional.close);
        expect(month[0]?.close).toBe(provisional.close);
        expect(ranged).toEqual(week);
      });

      it('con la vela 1d real de esa sesión ya escrita NO se duplica ni se sobrescribe', async () => {
        const candles = await daily('PRVB');

        expect(candles).toEqual(PRVB_1D);
        expect(candles.filter((candle) => candle.time === SESSION)).toEqual([lastOf(PRVB_1D)]);
        // Los datos reales del worker, no el agregado de las velas de 1 minuto.
        expect(lastOf(candles)).not.toEqual(sessionCandle(PRVA_1M, SESSION));
      });

      it('con la vela 1d real escrita, 1w y 1M tampoco cuentan la sesión dos veces', async () => {
        const weekly = await candlesOf('/api/v1/instruments/PRVB/candles?interval=1w&limit=5000');
        const monthly = await candlesOf('/api/v1/instruments/PRVB/candles?interval=1M&limit=5000');

        expect(weekly).toEqual(aggregate(PRVB_1D, weekStart));
        expect(monthly).toEqual(aggregate(PRVB_1D, monthStart));
      });

      it('divisas: la sesión es la fecha UTC, así que cruzar la medianoche da dos provisionales', async () => {
        const candles = await daily('PRVF');

        const before = PRVF_1M.filter((candle) => candle.time < NEXT_DAY);
        const after = PRVF_1M.filter((candle) => candle.time >= NEXT_DAY);
        expect(before).toHaveLength(180); // 21:00-23:59 UTC del 14
        expect(after).toHaveLength(120); // 00:00-01:59 UTC del 15
        expect(candles.slice(0, -2)).toEqual(PRVF_1D);
        expect(candles.slice(-2)).toEqual([
          sessionCandle(before, SESSION),
          sessionCandle(after, NEXT_DAY),
        ]);
        expect(candles.slice(-2).map((candle) => iso(candle.time))).toEqual([
          '2026-07-14T00:00:00.000Z',
          '2026-07-15T00:00:00.000Z',
        ]);
        expect(PRVF_OPEN).toBeLessThan(NEXT_DAY);
      });

      it('divisas con limit=1: la provisional más reciente', async () => {
        const candles = await candlesOf('/api/v1/instruments/PRVF/candles?interval=1d&limit=1');
        const after = PRVF_1M.filter((candle) => candle.time >= NEXT_DAY);

        expect(candles).toEqual([sessionCandle(after, NEXT_DAY)]);
      });

      it('sin velas diarias no se inventan provisionales (EUR/USD solo tiene velas de 1 minuto)', async () => {
        expect(await daily('EUR/USD')).toEqual([]);
        expect(
          await candlesOf('/api/v1/instruments/EUR%2FUSD/candles?interval=1w&limit=5000'),
        ).toEqual([]);
      });

      it('sin sesiones posteriores a la última vela diaria nada cambia (AAPL)', async () => {
        // Las velas de 1 minuto de AAPL son del 6 y el 9 de marzo, anteriores a su última vela 1d.
        expect(await daily('AAPL')).toEqual(AAPL_1D);
        expect(await candlesOf('/api/v1/instruments/AAPL/candles?interval=1w&limit=5000')).toEqual(
          aggregate(AAPL_1D, weekStart),
        );
      });

      it('sin intradía (CSPX.L) nada cambia', async () => {
        expect(await daily('CSPX.L')).toEqual(CSPX_1D);
        expect(
          await candlesOf('/api/v1/instruments/CSPX.L/candles?interval=1M&limit=5000'),
        ).toEqual(aggregate(CSPX_1D, monthStart));
      });

      it('los intervalos intradía no se ven afectados', async () => {
        const minutes = await candlesOf('/api/v1/instruments/PRVA/candles?interval=1m&limit=5000');
        const hourly = await candlesOf('/api/v1/instruments/PRVA/candles?interval=1h&limit=5000');

        expect(minutes).toEqual(PRVA_1M);
        expect(hourly.length).toBeGreaterThan(0);
        expect(hourly.every((candle) => candle.time % 1800 === 0)).toBe(true);
      });
    });

    describe('errores', () => {
      it.each(['1m', '5m', '15m', '30m', '1h', '4h'])(
        'CSPX.L con %s responde 400 con el mensaje de solo velas diarias',
        async (interval) => {
          const response = await get(
            `/api/v1/instruments/CSPX.L/candles?interval=${interval}`,
          ).expect(400);

          expect(response.body).toEqual({
            statusCode: 400,
            error: 'Bad Request',
            message: 'Este instrumento solo tiene velas diarias (1d, 1w, 1M)',
          });
          expect(response.headers['cache-control']).toBeUndefined();
        },
      );

      it('SXR8.DE también es solo diario', async () => {
        await get('/api/v1/instruments/SXR8.DE/candles?interval=1h').expect(400);
        await get('/api/v1/instruments/SXR8.DE/candles?interval=1d').expect(200);
      });

      it('responde 404 si el instrumento no existe y 400 si el símbolo es inválido', async () => {
        await get('/api/v1/instruments/NOPE/candles?interval=1d').expect(404);
        await get('/api/v1/instruments/A%24/candles?interval=1d').expect(400);
      });

      it('responde 400 con interval, fechas o limit inválidos', async () => {
        await get('/api/v1/instruments/AAPL/candles').expect(400);
        await get('/api/v1/instruments/AAPL/candles?interval=2h').expect(400);
        await get('/api/v1/instruments/AAPL/candles?interval=1d&from=ayer').expect(400);
        await get(
          '/api/v1/instruments/AAPL/candles?interval=1d&from=2026-03-02&to=2026-03-01',
        ).expect(400);
        await get('/api/v1/instruments/AAPL/candles?interval=1d&limit=5001').expect(400);
        await get('/api/v1/instruments/AAPL/candles?interval=1d&limit=0').expect(400);
      });

      it('un instrumento sin velas devuelve una lista vacía, no un error', async () => {
        for (const interval of ['1m', '1h', '1d', '1w', '1M'] as Timeframe[]) {
          const response = await get(
            `/api/v1/instruments/NODATA/candles?interval=${interval}`,
          ).expect(200);

          expect(response.body).toEqual({ symbol: 'NODATA', interval, candles: [] });
        }
      });

      it('el SQL no se ve afectado por texto malicioso en los parámetros', async () => {
        const attack = encodeURIComponent("1d'; DROP TABLE candles_1d; --");

        await get(`/api/v1/instruments/AAPL/candles?interval=${attack}`).expect(400);
        expect(
          await candlesOf('/api/v1/instruments/AAPL/candles?interval=1d&limit=1'),
        ).toHaveLength(1);
      });
    });
  });
});
