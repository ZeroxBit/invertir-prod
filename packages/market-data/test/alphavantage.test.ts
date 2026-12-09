import { inspect } from 'node:util';

import { sessionDateToUnix, type Candle, type Timeframe } from '@invertir/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AlphaVantageProvider,
  CreditLimiter,
  IRISH_ETFS,
  type AlphaVantageProviderOptions,
  type ProviderErrorContext,
} from '../src';
import {
  TEST_API_KEY,
  createFakeClock,
  createFetchStub,
  failureOf,
  fixture,
  jsonResponse,
  type RecordedCall,
} from './helpers';

type Handler = (call: RecordedCall) => Response | Promise<Response>;

const DAILY = () => fixture('daily_cspx', 'alphavantage');
const BURST = () => fixture('err_burst_limit', 'alphavantage');
const HOUR = 3_600_000;
/** Respuesta real de Alpha Vantage a VUSA.LON en varios intentos (luego devolvió la serie). */
const INVALID_API_CALL =
  'Invalid API call. Please retry or visit the documentation (https://www.alphavantage.co/documentation/) for TIME_SERIES_DAILY.';

/** Proveedor con `fetch`, reloj y espera simulados: no hay red ni esperas reales. */
function setup(handler: Handler, options: Partial<AlphaVantageProviderOptions> = {}) {
  const clock = createFakeClock('2026-11-30T15:00:00Z');
  const stub = createFetchStub(handler);
  const provider = new AlphaVantageProvider({
    apiKey: TEST_API_KEY,
    fetch: stub.fetch,
    now: clock.now,
    sleep: clock.sleep,
    ...options,
  });
  return { provider, clock, calls: stub.calls };
}

const serveDaily: Handler = () => jsonResponse(DAILY());

/** Velas diarias de la fixture, calculadas aparte del código que se prueba. */
function fixtureCandles(): Candle[] {
  const series = DAILY()['Time Series (Daily)'] as Record<string, Record<string, string>>;
  return Object.entries(series)
    .map(([date, v]) => ({
      time: Date.parse(`${date}T00:00:00Z`) / 1000,
      open: Number(v['1. open']),
      high: Number(v['2. high']),
      low: Number(v['3. low']),
      close: Number(v['4. close']),
      volume: Number(v['5. volume']),
    }))
    .sort((a, b) => a.time - b.time);
}

/** Agrupa velas por una clave de periodo y las combina (implementación independiente de la del adaptador). */
function groupBy(candles: Candle[], keyOf: (c: Candle) => number): Candle[] {
  const groups = new Map<number, Candle[]>();
  for (const c of candles) groups.set(keyOf(c), [...(groups.get(keyOf(c)) ?? []), c]);
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([time, parts]) => ({
      time,
      open: parts[0]!.open,
      high: Math.max(...parts.map((p) => p.high)),
      low: Math.min(...parts.map((p) => p.low)),
      close: parts[parts.length - 1]!.close,
      volume: parts.reduce((sum, p) => sum + p.volume, 0),
    }));
}

const mondayOf = (c: Candle) => {
  const d = new Date(c.time * 1000);
  return (
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)) / 1000
  );
};
const monthStartOf = (c: Candle) => {
  const d = new Date(c.time * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
};

describe('AlphaVantageProvider: petición', () => {
  it('pide TIME_SERIES_DAILY compact con la clave en el parámetro apikey', async () => {
    const { provider, calls } = setup(serveDaily);
    await provider.getCandles('CSPX.L', '1d');

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(`${call!.url.origin}${call!.url.pathname}`).toBe('https://www.alphavantage.co/query');
    expect(call?.param('function')).toBe('TIME_SERIES_DAILY');
    expect(call?.param('symbol')).toBe('CSPX.LON');
    expect(call?.param('outputsize')).toBe('compact');
    // Alpha Vantage no admite cabeceras de autenticación: la clave va en la URL.
    expect(call?.param('apikey')).toBe(TEST_API_KEY);
    expect(call?.headers.get('authorization')).toBeNull();
    expect(call?.signal).toBeDefined();
  });

  it('traduce cada símbolo canónico al de Alpha Vantage', async () => {
    const { provider, calls } = setup(serveDaily);
    for (const { instrument } of IRISH_ETFS) await provider.getCandles(instrument.symbol, '1d');
    expect(calls.map((c) => c.param('symbol'))).toEqual([
      'CSPX.LON',
      'VUAA.LON',
      'VUSA.LON',
      'IWDA.LON',
      'EQQQ.LON',
      'CNDX.LON',
      'VWRA.LON',
      'EXUS.DEX',
    ]);
  });

  it('acepta el símbolo en minúsculas y respeta una baseUrl y outputSize propios', async () => {
    const { provider, calls } = setup(serveDaily, {
      baseUrl: 'http://localhost:9999/query',
      outputSize: 'full',
    });
    await provider.getCandles('cspx.l', '1d');
    expect(calls[0]?.url.href.startsWith('http://localhost:9999/query?')).toBe(true);
    expect(calls[0]?.param('outputsize')).toBe('full');
    expect(calls[0]?.param('symbol')).toBe('CSPX.LON');
  });

  it('rechaza una apiKey vacía y se identifica como alphavantage', () => {
    expect(() => new AlphaVantageProvider({ apiKey: ' ' })).toThrow(/apiKey/);
    expect(setup(serveDaily).provider.name).toBe('alphavantage');
  });
});

describe('AlphaVantageProvider.getCandles: velas diarias', () => {
  it('mapea daily_cspx: 100 sesiones ascendentes con la fecha de la sesión a las 00:00 UTC', async () => {
    const { provider } = setup(serveDaily);
    const candles = await provider.getCandles('CSPX.L', '1d');

    expect(candles).toHaveLength(100);
    expect(candles[0]).toEqual({
      time: sessionDateToUnix('2026-07-10'),
      open: 810.57,
      high: 814.04,
      low: 808.5,
      close: 813.67,
      volume: 60827,
    });
    expect(candles[99]).toEqual({
      time: sessionDateToUnix('2026-11-27'),
      open: 789.11,
      high: 791.92,
      low: 779.24,
      close: 786.42,
      volume: 163165,
    });
    expect(candles).toEqual(fixtureCandles());
    for (let i = 1; i < candles.length; i++) {
      expect(candles[i]!.time).toBeGreaterThan(candles[i - 1]!.time);
    }
    for (const c of candles) {
      expect(c.time % 86400).toBe(0);
      expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
      expect(c.high).toBeGreaterThanOrEqual(Math.max(c.open, c.close));
    }
  });

  it('limit devuelve las últimas velas y from/to acotan el rango por día', async () => {
    const { provider } = setup(serveDaily);
    const last3 = await provider.getCandles('CSPX.L', '1d', { limit: 3 });
    expect(last3.map((c) => new Date(c.time * 1000).toISOString().slice(0, 10))).toEqual([
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
    ]);

    const ranged = await provider.getCandles('CSPX.L', '1d', {
      from: new Date('2026-11-24T15:00:00Z'),
      to: new Date('2026-11-26T10:00:00Z'),
    });
    expect(ranged.map((c) => new Date(c.time * 1000).toISOString().slice(0, 10))).toEqual([
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
    ]);
    expect(await provider.getCandles('CSPX.L', '1d', { from: new Date('2027-01-01Z') })).toEqual(
      [],
    );
  });

  it('devuelve copias: modificar el resultado no altera la caché', async () => {
    const { provider } = setup(serveDaily);
    const first = await provider.getCandles('CSPX.L', '1d');
    first[99]!.close = -1;
    first.pop();
    const second = await provider.getCandles('CSPX.L', '1d');
    expect(second).toHaveLength(100);
    expect(second[99]?.close).toBe(786.42);
  });

  it('una serie vacía da una lista vacía y una serie ausente es un error provider', async () => {
    const empty = setup(() => jsonResponse({ 'Meta Data': {}, 'Time Series (Daily)': {} }));
    await expect(empty.provider.getCandles('CSPX.L', '1d')).resolves.toEqual([]);
    await expect(empty.provider.getQuotes(['CSPX.L'])).resolves.toEqual([]);

    const missing = setup(() => jsonResponse({ 'Meta Data': {} }));
    expect(await failureOf(() => missing.provider.getCandles('CSPX.L', '1d'))).toMatchObject({
      code: 'provider',
    });
  });

  it('descarta las filas incompletas o con fecha inválida', async () => {
    const good = {
      '1. open': '1',
      '2. high': '2',
      '3. low': '0.5',
      '4. close': '1.5',
      '5. volume': '10',
    };
    const { provider } = setup(() =>
      jsonResponse({
        'Time Series (Daily)': {
          '2026-11-27': good,
          '2026-02-30': good,
          ayer: good,
          '2026-11-26': { ...good, '4. close': '' },
          '2026-11-25': 'no es un objeto',
          '2026-11-24': { ...good, '5. volume': undefined },
        },
      }),
    );
    const candles = await provider.getCandles('CSPX.L', '1d');
    expect(candles.map((c) => [c.time, c.volume])).toEqual([
      [sessionDateToUnix('2026-11-24'), 0],
      [sessionDateToUnix('2026-11-27'), 10],
    ]);
  });
});

describe('AlphaVantageProvider.getCandles: velas semanales y mensuales', () => {
  it('1w agrega la serie diaria: semanas fechadas el lunes', async () => {
    const { provider, calls } = setup(serveDaily);
    const weekly = await provider.getCandles('CSPX.L', '1w');

    expect(weekly).toEqual(groupBy(fixtureCandles(), mondayOf));
    expect(weekly.every((c) => new Date(c.time * 1000).getUTCDay() === 1)).toBe(true);
    // Semana del 23 al 27 de nov.: 5 sesiones.
    expect(weekly[weekly.length - 1]).toEqual({
      time: sessionDateToUnix('2026-11-23'),
      open: 764.85,
      high: 791.92,
      low: 753.01,
      close: 786.42,
      volume: 971565,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.param('function')).toBe('TIME_SERIES_DAILY');
  });

  it('1M agrega la serie diaria: meses fechados el día 1', async () => {
    const { provider } = setup(serveDaily);
    const monthly = await provider.getCandles('CSPX.L', '1M');

    expect(monthly).toEqual(groupBy(fixtureCandles(), monthStartOf));
    expect(monthly.map((c) => new Date(c.time * 1000).toISOString().slice(0, 10))).toEqual([
      '2026-07-01',
      '2026-08-01',
      '2026-09-01',
      '2026-10-01',
      '2026-11-01',
    ]);
    const daily = fixtureCandles();
    const november = daily.filter((c) => c.time >= sessionDateToUnix('2026-11-01'));
    expect(monthly[4]).toMatchObject({
      open: november[0]!.open,
      close: 786.42,
      volume: november.reduce((sum, c) => sum + c.volume, 0),
    });
  });

  it('1w y 1M respetan limit y from/to', async () => {
    const { provider } = setup(serveDaily);
    expect(await provider.getCandles('CSPX.L', '1w', { limit: 2 })).toHaveLength(2);
    const monthly = await provider.getCandles('CSPX.L', '1M', {
      from: new Date('2026-10-01T00:00:00Z'),
    });
    expect(monthly.map((c) => c.time)).toEqual([
      sessionDateToUnix('2026-10-01'),
      sessionDateToUnix('2026-11-01'),
    ]);
  });
});

describe('AlphaVantageProvider.getCandles: parámetros e intradía', () => {
  it.each(['1m', '5m', '15m', '30m', '1h', '4h'] as const)(
    'el intervalo intradía %s falla con plan sin hacer peticiones',
    async (interval) => {
      const { provider, calls } = setup(serveDaily);
      const error = await failureOf(() => provider.getCandles('CSPX.L', interval));
      expect(error).toMatchObject({ code: 'plan', retryable: false });
      expect(error.message).toMatch(/solo hay velas diarias para este instrumento/i);
      expect(calls).toHaveLength(0);
    },
  );

  it('un símbolo que no es de la lista curada es not_found y no gasta peticiones', async () => {
    const { provider, calls } = setup(serveDaily);
    for (const symbol of ['AAPL', 'ACN', 'CSPX.LON', 'EUR/USD']) {
      expect(await failureOf(() => provider.getCandles(symbol, '1d'))).toMatchObject({
        code: 'not_found',
      });
    }
    expect(calls).toHaveLength(0);
  });

  it('rechaza parámetros inválidos sin hacer peticiones', async () => {
    const { provider, calls } = setup(serveDaily);
    const bad = (run: () => Promise<unknown>) => failureOf(run).then((e) => e.code);
    expect(await bad(() => provider.getCandles('../x', '1d'))).toBe('bad_request');
    expect(await bad(() => provider.getCandles('CSPX.L', '2d' as Timeframe))).toBe('bad_request');
    expect(await bad(() => provider.getCandles('CSPX.L', '1d', { limit: 0 }))).toBe('bad_request');
    expect(await bad(() => provider.getCandles('CSPX.L', '1d', { to: new Date('x') }))).toBe(
      'bad_request',
    );
    expect(calls).toHaveLength(0);
  });
});

describe('AlphaVantageProvider.getQuotes: derivada de la serie diaria', () => {
  it('coincide con GLOBAL_QUOTE (quote_cspx) sin pedirlo', async () => {
    const { provider, calls } = setup(serveDaily);
    const [quote] = await provider.getQuotes(['CSPX.L']);
    const global = fixture('quote_cspx', 'alphavantage')['Global Quote'];

    expect(quote).toEqual({
      symbol: 'CSPX.L',
      price: 786.42,
      change: 5.13,
      changePercent: 0.6566,
      volume: 163165,
      previousClose: 781.29,
      dayHigh: 791.92,
      dayLow: 779.24,
      updatedAt: '2026-11-27T00:00:00.000Z',
    });
    // Los mismos datos que la cotización real de Alpha Vantage.
    expect(quote?.price).toBe(Number(global['05. price']));
    expect(quote?.previousClose).toBe(Number(global['08. previous close']));
    expect(quote?.change).toBe(Number(global['09. change']));
    expect(quote?.changePercent).toBeCloseTo(parseFloat(global['10. change percent']), 4);
    expect(quote?.volume).toBe(Number(global['06. volume']));
    expect(quote?.dayHigh).toBe(Number(global['03. high']));
    expect(quote?.dayLow).toBe(Number(global['04. low']));
    expect(quote?.updatedAt.slice(0, 10)).toBe(global['07. latest trading day']);
    // Nunca se pide GLOBAL_QUOTE: solo TIME_SERIES_DAILY.
    expect(calls.map((c) => c.param('function'))).toEqual(['TIME_SERIES_DAILY']);
  });

  it('con una sola sesión no hay variación', async () => {
    const only = {
      '1. open': '10',
      '2. high': '12',
      '3. low': '9',
      '4. close': '11',
      '5. volume': '5',
    };
    const { provider } = setup(() =>
      jsonResponse({ 'Time Series (Daily)': { '2026-11-27': only } }),
    );
    const [quote] = await provider.getQuotes(['CSPX.L']);
    expect(quote).toMatchObject({ price: 11, previousClose: 11, change: 0, changePercent: 0 });
  });

  it('devuelve las cotizaciones en el orden pedido, sin repetidos, y omite los que no son irlandeses', async () => {
    const { provider, calls } = setup(serveDaily);
    const quotes = await provider.getQuotes(['exus.de', 'AAPL', 'CSPX.L', 'cspx.l', '??', 'ACN']);
    expect(quotes.map((q) => q.symbol)).toEqual(['EXUS.DE', 'CSPX.L']);
    expect(calls.map((c) => c.param('symbol'))).toEqual(['EXUS.DEX', 'CSPX.LON']);
  });

  it('sin símbolos irlandeses no hace peticiones', async () => {
    const { provider, calls } = setup(serveDaily);
    expect(await provider.getQuotes([])).toEqual([]);
    expect(await provider.getQuotes(['AAPL', 'SPY'])).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe('AlphaVantageProvider.getQuotes: un símbolo que falla no deja sin cotización a los demás', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Los 8 ETF de la lista curada, en el orden de `IRISH_ETFS`. */
  const ALL = IRISH_ETFS.map((e) => e.instrument.symbol);
  type Reported = ProviderErrorContext & { error: unknown };

  /** Recoge los avisos de fallo parcial en lugar de escribirlos con `console.warn`. */
  function collector() {
    const reported: Reported[] = [];
    return {
      reported,
      onError: (error: unknown, context: ProviderErrorContext) => {
        reported.push({ error, ...context });
      },
    };
  }

  /** Responde con `overrides` según el símbolo de Alpha Vantage (`CSPX.LON`...); el resto, la serie. */
  function bySymbol(overrides: Record<string, Handler>): Handler {
    return (call) => overrides[call.param('symbol') ?? '']?.(call) ?? jsonResponse(DAILY());
  }

  const invalidCall: Handler = () => jsonResponse({ 'Error Message': INVALID_API_CALL });
  const dailyLimit: Handler = () =>
    jsonResponse({ Information: 'Our standard API rate limit is 25 requests per day.' });
  const authError: Handler = () =>
    jsonResponse({ 'Error Message': 'the parameter apikey is invalid or missing.' });

  it('VUSA.LON con "Invalid API call" (caso real): se omite VUSA.L y llegan las otras 7, en orden', async () => {
    const { reported, onError } = collector();
    const { provider, calls } = setup(bySymbol({ 'VUSA.LON': invalidCall }), { onError });

    const quotes = await provider.getQuotes(ALL);

    expect(quotes.map((q) => q.symbol)).toEqual(ALL.filter((s) => s !== 'VUSA.L'));
    // Una petición por símbolo: el fallo no provoca reintentos que gasten el cupo diario.
    expect(calls).toHaveLength(8);
    expect(calls.filter((c) => c.param('symbol') === 'VUSA.LON')).toHaveLength(1);
    // El fallo se avisa, con el símbolo afectado y un error reintentable.
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ provider: 'alphavantage', symbols: ['VUSA.L'] });
    expect(reported[0]?.error).toMatchObject({ code: 'provider', retryable: true });
  });

  it('el símbolo fallido no se guarda en la caché: la siguiente llamada solo lo vuelve a pedir a él', async () => {
    const { reported, onError } = collector();
    let vusaAttempts = 0;
    const { provider, calls } = setup(
      bySymbol({
        'VUSA.LON': (call) => (vusaAttempts++ === 0 ? invalidCall(call) : serveDaily(call)),
      }),
      { onError },
    );

    expect((await provider.getQuotes(ALL)).map((q) => q.symbol)).toHaveLength(7);
    expect(calls).toHaveLength(8);

    const second = await provider.getQuotes(ALL);
    expect(second.map((q) => q.symbol)).toEqual(ALL);
    expect(calls).toHaveLength(9);
    expect(calls[8]?.param('symbol')).toBe('VUSA.LON');
    expect(reported).toHaveLength(1);
  });

  describe.each([
    [
      'un fallo de red',
      () => {
        throw new TypeError('fetch failed');
      },
      'network',
    ],
    ['un HTTP 503', () => new Response('{}', { status: 503 }), 'provider'],
    [
      'un tiempo de espera agotado',
      (call: RecordedCall) =>
        new Promise<Response>((_resolve, reject) => {
          call.signal?.addEventListener('abort', () => reject(call.signal?.reason));
        }),
      'network',
    ],
  ] as const)('con %s en un símbolo', (_name, failing, code) => {
    it('sigue con los demás y avisa del fallo', async () => {
      const { reported, onError } = collector();
      const { provider, calls } = setup(bySymbol({ 'VUAA.LON': failing }), {
        onError,
        timeoutMs: 25,
      });
      const quotes = await provider.getQuotes(['CSPX.L', 'VUAA.L', 'IWDA.L']);
      expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L', 'IWDA.L']);
      expect(calls).toHaveLength(3);
      expect(reported).toHaveLength(1);
      expect(reported[0]).toMatchObject({ symbols: ['VUAA.L'] });
      expect(reported[0]?.error).toMatchObject({ code, retryable: true });
    });
  });

  it.each([
    ['sin la serie diaria', () => jsonResponse({ 'Meta Data': {} })],
    ['con la serie con forma inválida', () => jsonResponse({ 'Time Series (Daily)': 'no' })],
    ['que no es JSON', () => new Response('<html>no soy json</html>', { status: 200 })],
    ['con un aviso desconocido', () => jsonResponse({ Information: 'Algo inesperado.' })],
  ])('una respuesta %s en un símbolo lo omite y sigue con los demás', async (_name, failing) => {
    const { reported, onError } = collector();
    const { provider, calls } = setup(bySymbol({ 'VUAA.LON': failing }), { onError });
    const quotes = await provider.getQuotes(['CSPX.L', 'VUAA.L', 'IWDA.L']);
    expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L', 'IWDA.L']);
    expect(calls).toHaveLength(3);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ symbols: ['VUAA.L'] });
    expect(reported[0]?.error).toMatchObject({ code: 'provider' });
  });

  it('un error de petición inválida de un símbolo (bad_request) también se salta', async () => {
    const { reported, onError } = collector();
    const { provider } = setup(
      bySymbol({
        'VUAA.LON': () => jsonResponse({ 'Error Message': 'Something else went wrong.' }),
      }),
      { onError },
    );
    const quotes = await provider.getQuotes(['CSPX.L', 'VUAA.L', 'IWDA.L']);
    expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L', 'IWDA.L']);
    expect(reported[0]?.error).toMatchObject({ code: 'bad_request' });
  });

  it('una serie vacía no es un fallo: el símbolo se omite sin avisar', async () => {
    const { reported, onError } = collector();
    const { provider } = setup(
      bySymbol({ 'VUAA.LON': () => jsonResponse({ 'Time Series (Daily)': {} }) }),
      { onError },
    );
    const quotes = await provider.getQuotes(['CSPX.L', 'VUAA.L']);
    expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L']);
    expect(reported).toEqual([]);
  });

  it('not_found (HTTP 404) se omite sin avisar; si todo es not_found, devuelve []', async () => {
    const { reported, onError } = collector();
    const notFound: Handler = () => new Response('{}', { status: 404 });
    const some = setup(bySymbol({ 'VUAA.LON': notFound }), { onError });
    expect((await some.provider.getQuotes(['CSPX.L', 'VUAA.L'])).map((q) => q.symbol)).toEqual([
      'CSPX.L',
    ]);

    const all = setup(notFound, { onError });
    await expect(all.provider.getQuotes(['CSPX.L', 'VUAA.L'])).resolves.toEqual([]);
    expect(all.calls).toHaveLength(2);
    expect(reported).toEqual([]);
  });

  describe.each([
    ['el cupo diario (budget_exhausted)', dailyLimit, 'budget_exhausted', 1],
    ['una clave inválida (auth)', authError, 'auth', 1],
    [
      'el límite por segundo que persiste (rate_limit)',
      () => jsonResponse(BURST()),
      'rate_limit',
      2,
    ],
  ] as const)('con %s', (_name, failing, code, requestsForFailingSymbol) => {
    it('deja de pedir, devuelve lo ya obtenido y avisa con los símbolos que faltan', async () => {
      const { reported, onError } = collector();
      const { provider, calls } = setup(bySymbol({ 'VUSA.LON': failing }), { onError });

      const quotes = await provider.getQuotes(['CSPX.L', 'VUAA.L', 'VUSA.L', 'IWDA.L', 'EQQQ.L']);

      expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L', 'VUAA.L']);
      // Dos símbolos buenos y el que corta (con su único reintento, si es rate_limit): ni uno más.
      expect(calls).toHaveLength(2 + requestsForFailingSymbol);
      expect(calls.map((c) => c.param('symbol'))).not.toContain('IWDA.LON');
      expect(calls.map((c) => c.param('symbol'))).not.toContain('EQQQ.LON');
      expect(reported).toHaveLength(1);
      expect(reported[0]).toMatchObject({
        provider: 'alphavantage',
        symbols: ['VUSA.L', 'IWDA.L', 'EQQQ.L'],
      });
      expect(reported[0]?.error).toMatchObject({ code });
    });
  });

  it('tras cortar por el cupo, los símbolos en caché se devuelven igual y no gastan petición', async () => {
    const { reported, onError } = collector();
    // Cupo de 3 peticiones: dos para llenar la caché, una para CSPX.L; VUAA.L ya no tiene cupo.
    const { provider, calls } = setup(serveDaily, { requestsPerDay: 3, onError });
    await provider.getQuotes(['EXUS.DE', 'IWDA.L']);
    expect(calls).toHaveLength(2);

    const quotes = await provider.getQuotes(['CSPX.L', 'VUAA.L', 'EXUS.DE', 'IWDA.L']);

    // Orden pedido; EXUS.DE y IWDA.L salen de la caché aunque el corte ocurrió antes que ellos.
    expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L', 'EXUS.DE', 'IWDA.L']);
    expect(calls).toHaveLength(3);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ symbols: ['VUAA.L'] });
    expect(reported[0]?.error).toMatchObject({ code: 'budget_exhausted', retryable: false });

    // Con el cupo agotado, un símbolo en caché sigue sin gastar ni una petición.
    await expect(provider.getQuotes(['EXUS.DE'])).resolves.toHaveLength(1);
    expect(calls).toHaveLength(3);
  });

  it('con el cupo agotado y todo en caché, no hay error ni aviso', async () => {
    const { reported, onError } = collector();
    const { provider } = setup(serveDaily, { requestsPerDay: 1, onError });
    await provider.getQuotes(['CSPX.L']);
    await expect(provider.getQuotes(['CSPX.L'])).resolves.toHaveLength(1);
    expect(reported).toEqual([]);
  });

  describe('si no se consiguió ninguna cotización', () => {
    it('lanza el error del símbolo (todos transitorios: el primero) y avisa de los demás', async () => {
      const { reported, onError } = collector();
      const { provider, calls } = setup(
        bySymbol({
          'CSPX.LON': () => new Response('{}', { status: 503 }),
          'VUAA.LON': () => {
            throw new TypeError('fetch failed');
          },
        }),
        { onError },
      );
      const error = await failureOf(() => provider.getQuotes(['CSPX.L', 'VUAA.L']));
      expect(error).toMatchObject({ code: 'provider', status: 503, retryable: true });
      expect(calls).toHaveLength(2);
      expect(reported).toHaveLength(1);
      expect(reported[0]).toMatchObject({ symbols: ['VUAA.L'] });
      expect(reported[0]?.error).toMatchObject({ code: 'network' });
    });

    it('los errores que cortan van antes que los transitorios', async () => {
      const { reported, onError } = collector();
      const { provider, calls } = setup(
        bySymbol({
          'CSPX.LON': () => new Response('{}', { status: 503 }),
          'VUAA.LON': dailyLimit,
        }),
        { onError },
      );
      const error = await failureOf(() => provider.getQuotes(['CSPX.L', 'VUAA.L', 'IWDA.L']));
      expect(error).toMatchObject({ code: 'budget_exhausted' });
      expect(calls).toHaveLength(2); // IWDA.L ya no se pidió
      expect(reported).toHaveLength(1);
      expect(reported[0]).toMatchObject({ symbols: ['CSPX.L'] });
      expect(reported[0]?.error).toMatchObject({ code: 'provider' });
    });

    it('not_found no cuenta como fallo: lanza el otro error', async () => {
      const { provider } = setup(
        bySymbol({
          'CSPX.LON': () => new Response('{}', { status: 404 }),
          'VUAA.LON': invalidCall,
        }),
      );
      const error = await failureOf(() => provider.getQuotes(['CSPX.L', 'VUAA.L']));
      expect(error).toMatchObject({ code: 'provider', retryable: true });
    });

    it('un solo símbolo que falla lanza su error, sin aviso aparte', async () => {
      const { reported, onError } = collector();
      const { provider } = setup(invalidCall, { onError });
      const error = await failureOf(() => provider.getQuotes(['VUSA.L']));
      expect(error).toMatchObject({ code: 'provider', retryable: true });
      expect(reported).toEqual([]);
    });
  });

  it('un onError que lanza una excepción no rompe las cotizaciones obtenidas', async () => {
    const { provider } = setup(bySymbol({ 'VUAA.LON': invalidCall }), {
      onError: () => {
        throw new Error('manejador defectuoso');
      },
    });
    const quotes = await provider.getQuotes(['CSPX.L', 'VUAA.L']);
    expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L']);
  });

  it('sin onError, avisa con console.warn: proveedor, símbolos y código, sin la clave', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const secret = 'av+key/with=chars&more';
    const { provider } = setup(
      bySymbol({
        'VUAA.LON': () =>
          jsonResponse({
            'Error Message': `Invalid API call para ${secret} (codificada: ${encodeURIComponent(secret)})`,
          }),
      }),
      { apiKey: secret },
    );
    const quotes = await provider.getQuotes(['CSPX.L', 'VUAA.L']);
    expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L']);

    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain('alphavantage');
    expect(message).toContain('VUAA.L');
    expect(message).toContain('provider:');
    for (const text of [message, ...warn.mock.calls.flat().map(String)]) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain(encodeURIComponent(secret));
      expect(text).not.toMatch(/apikey=(?!\[oculta\])/i);
    }
  });

  it('el error que recibe onError tampoco contiene la clave', async () => {
    const { reported, onError } = collector();
    const { provider } = setup(
      bySymbol({
        'VUAA.LON': () =>
          jsonResponse({
            'Error Message': `Invalid API call apikey=${TEST_API_KEY} ${TEST_API_KEY}`,
          }),
      }),
      { onError },
    );
    await provider.getQuotes(['CSPX.L', 'VUAA.L']);
    const error = reported[0]?.error as Error;
    expect(error.message).not.toContain(TEST_API_KEY);
    expect(String(error)).not.toContain('SECRET');
    expect(JSON.stringify(reported)).not.toContain(TEST_API_KEY);
  });

  it('getCandles no cambia: sigue lanzando el error del símbolo', async () => {
    const { provider } = setup(bySymbol({ 'VUAA.LON': invalidCall }));
    await expect(provider.getCandles('CSPX.L', '1d')).resolves.toHaveLength(100);
    expect(await failureOf(() => provider.getCandles('VUAA.L', '1d'))).toMatchObject({
      code: 'provider',
      retryable: true,
    });
  });
});

describe('AlphaVantageProvider: EXUS.DE (Xtrackers MSCI World ex USA, Xetra, EUR)', () => {
  /** Serie diaria SINTÉTICA con la forma de Alpha Vantage; el último cierre es el real del 2026-12-08 (40.54 EUR). */
  const exusSeries = () => ({
    'Meta Data': { '2. Symbol': 'EXUS.DEX' },
    'Time Series (Daily)': {
      '2026-12-08': {
        '1. open': '40.48',
        '2. high': '40.60',
        '3. low': '40.42',
        '4. close': '40.54',
        '5. volume': '61250',
      },
      '2026-12-07': {
        '1. open': '40.30',
        '2. high': '40.45',
        '3. low': '40.25',
        '4. close': '40.41',
        '5. volume': '58300',
      },
    },
  });

  it('pide EXUS.DEX, deriva la cotización en EUR de Xetra y no pide nada más', async () => {
    const { provider, calls } = setup(() => jsonResponse(exusSeries()));

    const [quote] = await provider.getQuotes(['exus.de']);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.param('function')).toBe('TIME_SERIES_DAILY');
    expect(calls[0]?.param('symbol')).toBe('EXUS.DEX');
    expect(quote).toEqual({
      symbol: 'EXUS.DE',
      price: 40.54,
      change: 0.13,
      changePercent: 0.3217,
      volume: 61250,
      previousClose: 40.41,
      dayHigh: 40.6,
      dayLow: 40.42,
      updatedAt: '2026-12-08T00:00:00.000Z',
    });
    // Las velas salen de la misma serie, en caché.
    const candles = await provider.getCandles('EXUS.DE', '1d');
    expect(candles.map((c) => c.close)).toEqual([40.41, 40.54]);
    expect(calls).toHaveLength(1);
  });

  it('se presenta como instrumento de Xetra en EUR con MIC XETR, también en la búsqueda local', async () => {
    const { provider } = setup(serveDaily);
    const listed = (await provider.listInstruments()).find((i) => i.symbol === 'EXUS.DE');
    expect(listed).toMatchObject({
      exchange: 'XETRA',
      currency: 'EUR',
      micCode: 'XETR',
      isin: 'IE0006WW1TQ4',
    });
    expect(await provider.searchInstruments('xtrackers')).toEqual([
      {
        symbol: 'EXUS.DE',
        name: 'Xtrackers MSCI World ex USA UCITS ETF 1C',
        exchange: 'XETRA',
        type: 'etf',
        currency: 'EUR',
        micCode: 'XETR',
      },
    ]);
  });

  it('solo tiene velas diarias: el intradía es un error plan sin gastar peticiones', async () => {
    const { provider, calls } = setup(serveDaily);
    for (const interval of ['1m', '5m', '1h', '4h'] as const) {
      expect(await failureOf(() => provider.getCandles('EXUS.DE', interval))).toMatchObject({
        code: 'plan',
        retryable: false,
      });
    }
    expect(calls).toHaveLength(0);
  });

  it('SXR8.DE y EXUS.L no son de la lista: se omiten en getQuotes y son not_found en getCandles, sin peticiones', async () => {
    const { provider, calls } = setup(serveDaily);
    expect(await provider.getQuotes(['SXR8.DE', 'EXUS.L'])).toEqual([]);
    for (const symbol of ['SXR8.DE', 'EXUS.L']) {
      expect(await failureOf(() => provider.getCandles(symbol, '1d'))).toMatchObject({
        code: 'not_found',
      });
    }
    expect(calls).toHaveLength(0);
  });
});

describe('AlphaVantageProvider: caché de la serie diaria', () => {
  it('quote + velas 1d, 1w y 1M del mismo símbolo cuestan una sola petición', async () => {
    const { provider, calls } = setup(serveDaily);
    await provider.getQuotes(['CSPX.L']);
    await provider.getCandles('CSPX.L', '1d');
    await provider.getCandles('CSPX.L', '1w');
    await provider.getCandles('CSPX.L', '1M');
    await provider.getQuotes(['CSPX.L']);
    expect(calls).toHaveLength(1);
  });

  it('las consultas simultáneas por el mismo símbolo comparten una petición', async () => {
    const { provider, calls } = setup(serveDaily);
    await Promise.all([
      provider.getQuotes(['CSPX.L']),
      provider.getCandles('CSPX.L', '1d'),
      provider.getCandles('CSPX.L', '1w'),
    ]);
    expect(calls).toHaveLength(1);
  });

  it('cada símbolo tiene su propia entrada', async () => {
    const { provider, calls } = setup(serveDaily);
    await provider.getQuotes(['CSPX.L', 'VUAA.L']);
    await provider.getQuotes(['CSPX.L', 'VUAA.L']);
    expect(calls).toHaveLength(2);
  });

  it('caduca a las 6 horas (reloj inyectado)', async () => {
    const { provider, clock, calls } = setup(serveDaily);
    await provider.getCandles('CSPX.L', '1d');
    clock.advance(6 * HOUR - 1);
    await provider.getCandles('CSPX.L', '1d');
    expect(calls).toHaveLength(1);
    clock.advance(1);
    await provider.getCandles('CSPX.L', '1d');
    expect(calls).toHaveLength(2);
  });

  it('cacheTtlMs es configurable y con 0 no se usa caché', async () => {
    const short = setup(serveDaily, { cacheTtlMs: 1000 });
    await short.provider.getCandles('CSPX.L', '1d');
    short.clock.advance(1001);
    await short.provider.getCandles('CSPX.L', '1d');
    expect(short.calls).toHaveLength(2);

    const none = setup(serveDaily, { cacheTtlMs: 0 });
    await none.provider.getCandles('CSPX.L', '1d');
    await none.provider.getCandles('CSPX.L', '1d');
    expect(none.calls).toHaveLength(2);
  });

  it('un fallo no se guarda en la caché: la siguiente consulta vuelve a intentarlo', async () => {
    let attempt = 0;
    const { provider, calls } = setup(() =>
      attempt++ === 0
        ? jsonResponse({ 'Error Message': 'Invalid API call. Please retry' })
        : jsonResponse(DAILY()),
    );
    await expect(provider.getCandles('CSPX.L', '1d')).rejects.toMatchObject({ code: 'provider' });
    await expect(provider.getCandles('CSPX.L', '1d')).resolves.toHaveLength(100);
    expect(calls).toHaveLength(2);
  });
});

describe('AlphaVantageProvider: catálogo y búsqueda locales', () => {
  it('listInstruments devuelve la lista curada sin hacer peticiones', async () => {
    const { provider, calls } = setup(serveDaily);
    const instruments = await provider.listInstruments();
    expect(instruments.map((i) => i.symbol)).toEqual(IRISH_ETFS.map((e) => e.instrument.symbol));
    expect(instruments[0]).toEqual({
      symbol: 'CSPX.L',
      name: 'iShares Core S&P 500 UCITS ETF USD (Acc)',
      exchange: 'LSE',
      type: 'etf',
      currency: 'USD',
      country: 'Ireland',
      isin: 'IE00B5BMR087',
      micCode: 'XLON',
    });
    instruments[0]!.name = 'MODIFICADO';
    expect((await provider.listInstruments())[0]?.name).toContain('iShares');
    expect(calls).toHaveLength(0);
  });

  it('searchInstruments busca en la lista curada, en local', async () => {
    const { provider, calls } = setup(serveDaily);
    const sp500 = await provider.searchInstruments('cspx');
    expect(sp500).toEqual([
      {
        symbol: 'CSPX.L',
        name: 'iShares Core S&P 500 UCITS ETF USD (Acc)',
        exchange: 'LSE',
        type: 'etf',
        currency: 'USD',
        micCode: 'XLON',
      },
    ]);
    expect((await provider.searchInstruments('EXUS.DE'))[0]?.symbol).toBe('EXUS.DE');
    expect((await provider.searchInstruments('nasdaq')).map((r) => r.symbol)).toEqual([
      'EQQQ.L',
      'CNDX.L',
    ]);
    expect((await provider.searchInstruments('ishares', 2)).map((r) => r.symbol)).toEqual([
      'CSPX.L',
      'IWDA.L',
    ]);
    expect(await provider.searchInstruments('   ')).toEqual([]);
    expect(await provider.searchInstruments('AAPL')).toEqual([]);
    await expect(provider.searchInstruments('x', 0)).rejects.toMatchObject({ code: 'bad_request' });
    expect(calls).toHaveLength(0);
  });
});

describe('AlphaVantageProvider: límites del plan gratuito', () => {
  it('separa las peticiones al menos 1100 ms', async () => {
    const { provider, clock, calls } = setup(serveDaily);
    await provider.getQuotes(['CSPX.L', 'VUAA.L', 'IWDA.L']);
    expect(calls).toHaveLength(3);
    expect(clock.sleeps).toEqual([1100, 1100]);
  });

  it('minIntervalMs es configurable', async () => {
    const { provider, clock } = setup(serveDaily, { minIntervalMs: 2500 });
    await provider.getQuotes(['CSPX.L', 'VUAA.L']);
    expect(clock.sleeps).toEqual([2500]);
  });

  it('no espera si ya pasó el intervalo', async () => {
    const { provider, clock } = setup(serveDaily);
    await provider.getQuotes(['CSPX.L']);
    clock.advance(1100);
    await provider.getQuotes(['VUAA.L']);
    expect(clock.sleeps).toEqual([]);
  });

  it('requestsPerDay fija el tope diario: al agotarlo lanza budget_exhausted sin llamar', async () => {
    const { provider, calls } = setup(serveDaily, { requestsPerDay: 2 });
    await provider.getQuotes(['CSPX.L', 'VUAA.L']);
    const error = await failureOf(() => provider.getQuotes(['IWDA.L']));
    expect(error).toMatchObject({ code: 'budget_exhausted', retryable: false });
    expect(calls).toHaveLength(2);
    // Lo que ya está en caché sigue disponible sin gastar cupo.
    await expect(provider.getCandles('CSPX.L', '1d')).resolves.toHaveLength(100);
  });

  it('por defecto son 25 peticiones al día y se renuevan a las 00:00 UTC', async () => {
    const { provider, clock, calls } = setup(serveDaily, { cacheTtlMs: 0 });
    for (let i = 0; i < 25; i++) await provider.getCandles('CSPX.L', '1d');
    expect(calls).toHaveLength(25);
    expect(await failureOf(() => provider.getCandles('CSPX.L', '1d'))).toMatchObject({
      code: 'budget_exhausted',
    });
    expect(calls).toHaveLength(25);

    clock.set('2026-12-01T00:00:00Z');
    await expect(provider.getCandles('CSPX.L', '1d')).resolves.toHaveLength(100);
  });

  it('acepta un limitador propio', async () => {
    const limiter = new CreditLimiter({ perMinute: 60, perDay: 1 });
    const { provider } = setup(serveDaily, { limiter });
    await provider.getQuotes(['CSPX.L']);
    expect(await failureOf(() => provider.getQuotes(['VUAA.L']))).toMatchObject({
      code: 'budget_exhausted',
    });
  });
});

describe('AlphaVantageProvider: errores', () => {
  it('el límite por segundo (err_burst_limit, HTTP 200) reintenta una vez tras esperar el intervalo', async () => {
    let attempt = 0;
    const { provider, clock, calls } = setup(() =>
      attempt++ === 0 ? jsonResponse(BURST()) : jsonResponse(DAILY()),
    );
    await expect(provider.getCandles('CSPX.L', '1d')).resolves.toHaveLength(100);
    expect(calls).toHaveLength(2);
    expect(clock.sleeps).toEqual([1100]);
  });

  it('si el límite por segundo persiste, lanza rate_limit (reintentable) tras un solo reintento', async () => {
    const { provider, calls } = setup(() => jsonResponse(BURST()));
    const error = await failureOf(() => provider.getCandles('CSPX.L', '1d'));
    expect(error).toMatchObject({ code: 'rate_limit', retryable: true });
    expect(calls).toHaveLength(2);
  });

  it('un Note con "per second" también es rate_limit', async () => {
    const { provider } = setup(() =>
      jsonResponse({ Note: 'Please spread out your requests: 1 request per second.' }),
    );
    expect(await failureOf(() => provider.getCandles('CSPX.L', '1d'))).toMatchObject({
      code: 'rate_limit',
      retryable: true,
    });
  });

  it.each([
    [
      'Information',
      'Thank you for using Alpha Vantage! Our standard API rate limit is 25 requests per day. Please subscribe to any of the premium plans at https://www.alphavantage.co/premium/ to instantly remove all daily rate limits.',
    ],
    ['Note', 'You have reached the daily rate limit for this API key.'],
  ])(
    'el cupo diario (%s) es budget_exhausted, no reintentable y sin reintento',
    async (key, text) => {
      const { provider, calls } = setup(() => jsonResponse({ [key]: text }));
      const error = await failureOf(() => provider.getCandles('CSPX.L', '1d'));
      expect(error).toMatchObject({ code: 'budget_exhausted', retryable: false });
      expect(calls).toHaveLength(1);
    },
  );

  const PREMIUM_FULL =
    'Thank you for using Alpha Vantage! The outputsize=full parameter value is a premium feature for the TIME_SERIES_DAILY endpoint. You may subscribe to any of the premium plans at https://www.alphavantage.co/premium/ to instantly unlock all premium endpoints';

  it('un aviso premium es un error plan', async () => {
    const { provider } = setup(() => jsonResponse({ Information: PREMIUM_FULL }));
    expect(await failureOf(() => provider.getCandles('CSPX.L', '1d'))).toMatchObject({
      code: 'plan',
      retryable: false,
    });
    const other = setup(() =>
      jsonResponse({ Information: 'This endpoint requires a premium plan.' }),
    );
    expect(await failureOf(() => other.provider.getCandles('CSPX.L', '1d'))).toMatchObject({
      code: 'plan',
    });
  });

  it('con outputSize full recurre a compact si es premium en el plan', async () => {
    const { provider, calls } = setup(
      (call) =>
        call.param('outputsize') === 'full'
          ? jsonResponse({ Information: PREMIUM_FULL })
          : jsonResponse(DAILY()),
      { outputSize: 'full' },
    );
    await expect(provider.getCandles('CSPX.L', '1d')).resolves.toHaveLength(100);
    expect(calls.map((c) => c.param('outputsize'))).toEqual(['full', 'compact']);
  });

  it('con outputSize full, un error que no es de plan no provoca el recurso a compact', async () => {
    const { provider, calls } = setup(
      () => jsonResponse({ 'Error Message': 'Invalid API call.' }),
      {
        outputSize: 'full',
      },
    );
    await failureOf(() => provider.getCandles('CSPX.L', '1d'));
    expect(calls).toHaveLength(1);
  });

  it.each([
    [INVALID_API_CALL, 'provider', true],
    ['the parameter apikey is invalid or missing. Please claim your free API key.', 'auth', false],
    ['Something else went wrong with the parameters.', 'bad_request', false],
  ] as const)('Error Message "%s" → %s (retryable: %s)', async (message, code, retryable) => {
    const { provider } = setup(() => jsonResponse({ 'Error Message': message }));
    expect(await failureOf(() => provider.getCandles('CSPX.L', '1d'))).toMatchObject({
      code,
      retryable,
    });
  });

  it('"Invalid API call" de un símbolo de la lista curada es provider reintentable, no not_found', async () => {
    const { provider } = setup(() => jsonResponse({ 'Error Message': INVALID_API_CALL }));
    const error = await failureOf(() => provider.getCandles('VUSA.L', '1d'));
    expect(error).toMatchObject({ code: 'provider', retryable: true });
    expect(error.code).not.toBe('not_found');
    // El mensaje deja claro que es probablemente transitorio y conserva el texto del proveedor.
    expect(error.message).toMatch(/transitorio/);
    expect(error.message).toContain('Invalid API call');
  });

  it('"Invalid API call" no dispara reintentos dentro del adaptador: una petición por llamada', async () => {
    const { provider, calls } = setup(() => jsonResponse({ 'Error Message': INVALID_API_CALL }));
    await failureOf(() => provider.getCandles('VUSA.L', '1d'));
    expect(calls).toHaveLength(1);
    await failureOf(() => provider.getQuotes(['VUSA.L']));
    expect(calls).toHaveLength(2);
    // Tampoco con outputSize full: solo el plan premium provoca el recurso a compact.
    const full = setup(() => jsonResponse({ 'Error Message': INVALID_API_CALL }), {
      outputSize: 'full',
    });
    await failureOf(() => full.provider.getCandles('VUSA.L', '1d'));
    expect(full.calls).toHaveLength(1);
  });

  it('not_found sigue reservado a lo que no es de la lista curada y a un HTTP 404', async () => {
    const { provider, calls } = setup(serveDaily);
    expect(await failureOf(() => provider.getCandles('AAPL', '1d'))).toMatchObject({
      code: 'not_found',
      retryable: false,
    });
    expect(calls).toHaveLength(0);
  });

  it('un Information desconocido es provider', async () => {
    const { provider } = setup(() => jsonResponse({ Information: 'Algo inesperado.' }));
    expect(await failureOf(() => provider.getCandles('CSPX.L', '1d'))).toMatchObject({
      code: 'provider',
      retryable: false,
    });
  });

  describe.each([
    [401, 'auth', false],
    [403, 'plan', false],
    [404, 'not_found', false],
    [400, 'bad_request', false],
    [500, 'provider', true],
    [503, 'provider', true],
    [418, 'provider', false],
  ] as const)('HTTP %i', (status, code, retryable) => {
    it(`→ ${code} (retryable: ${retryable})`, async () => {
      const { provider } = setup(() => new Response('{}', { status }));
      expect(await failureOf(() => provider.getCandles('CSPX.L', '1d'))).toMatchObject({
        code,
        retryable,
        status,
      });
    });
  });

  it('HTTP 429 es rate_limit reintentable (tras un reintento)', async () => {
    const { provider, calls } = setup(() => new Response('{}', { status: 429 }));
    expect(await failureOf(() => provider.getCandles('CSPX.L', '1d'))).toMatchObject({
      code: 'rate_limit',
      retryable: true,
    });
    expect(calls).toHaveLength(2);
  });

  it('un cuerpo que no es JSON es provider', async () => {
    const { provider } = setup(() => new Response('<html>no soy json</html>', { status: 200 }));
    expect(await failureOf(() => provider.getCandles('CSPX.L', '1d'))).toMatchObject({
      code: 'provider',
    });
  });

  it('un fallo de red es network y reintentable', async () => {
    const { provider } = setup(() => {
      throw new TypeError('fetch failed');
    });
    const error = await failureOf(() => provider.getCandles('CSPX.L', '1d'));
    expect(error).toMatchObject({ code: 'network', retryable: true });
    expect(error.message).toContain('fetch failed');
  });

  it('se agota el tiempo de espera → network reintentable', async () => {
    const { provider, calls } = setup(
      (call) =>
        new Promise<Response>((_resolve, reject) => {
          call.signal?.addEventListener('abort', () => reject(call.signal?.reason));
        }),
      { timeoutMs: 25 },
    );
    const error = await failureOf(() => provider.getCandles('CSPX.L', '1d'));
    expect(error).toMatchObject({ code: 'network', retryable: true });
    expect(error.message).toMatch(/tiempo de espera agotado \(25 ms\)/i);
    expect(calls).toHaveLength(1);
  });
});

describe('AlphaVantageProvider: la clave de API nunca aparece', () => {
  const key = TEST_API_KEY;
  /** Una clave con caracteres que cambian al codificarla en una URL. */
  const trickyKey = 'av+key/with=chars&more';

  function expectNoKey(error: Error, secret = key) {
    for (const text of [
      error.message,
      String(error),
      error.stack ?? '',
      JSON.stringify(error),
      JSON.stringify({ ...error }),
      inspect(error, { depth: 5 }),
    ]) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain(encodeURIComponent(secret));
      expect(text).not.toContain('SECRET');
      expect(text).not.toMatch(/apikey=(?!\[oculta\])/i);
    }
    expect((error as { cause?: unknown }).cause).toBeUndefined();
  }

  const scenarios: Array<[string, (secret: string) => Handler]> = [
    ['el límite por segundo', () => () => jsonResponse(BURST())],
    [
      'el cupo diario',
      () => () => jsonResponse({ Information: 'rate limit is 25 requests per day' }),
    ],
    [
      'un Error Message que repite la clave y la URL',
      (secret) => () =>
        jsonResponse({
          'Error Message': `Invalid API call for https://www.alphavantage.co/query?function=X&apikey=${secret} (key ${secret}, encoded ${encodeURIComponent(secret)})`,
        }),
    ],
    [
      'un Information que repite la clave',
      (secret) => () => jsonResponse({ Information: `Your key ${secret} is premium` }),
    ],
    ['HTTP 500', () => () => new Response('boom', { status: 500 })],
    ['HTTP 429', () => () => new Response('slow down', { status: 429 })],
    [
      'una respuesta que no es JSON',
      (secret) => () => new Response(`eco ${secret}`, { status: 200 }),
    ],
    [
      'un fallo de red cuyo mensaje contiene la URL con la clave',
      (secret) => () => {
        throw new TypeError(
          `fetch failed: GET https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=CSPX.LON&apikey=${secret}`,
        );
      },
    ],
    [
      'un fallo de red con la clave codificada',
      (secret) => () => {
        throw new Error(`request to ...apikey=${encodeURIComponent(secret)} failed`);
      },
    ],
  ];

  describe.each([
    ['clave normal', key],
    ['clave con caracteres especiales', trickyKey],
  ])('con una %s', (_label, secret) => {
    it.each(scenarios)('en el error de %s', async (_name, makeHandler) => {
      const { provider } = setup(makeHandler(secret), { apiKey: secret });
      expectNoKey(await failureOf(() => provider.getCandles('CSPX.L', '1d')), secret);
      expectNoKey(await failureOf(() => provider.getQuotes(['VUAA.L'])), secret);
    });
  });

  it('en el error de tiempo de espera', async () => {
    const { provider } = setup(
      (call) =>
        new Promise<Response>((_resolve, reject) => {
          call.signal?.addEventListener('abort', () => reject(call.signal?.reason));
        }),
      { timeoutMs: 10 },
    );
    expectNoKey(await failureOf(() => provider.getCandles('CSPX.L', '1d')));
  });

  it('en el error de cupo agotado, de plan y de símbolo no soportado', async () => {
    const { provider } = setup(serveDaily, { requestsPerDay: 1 });
    await provider.getQuotes(['CSPX.L']);
    expectNoKey(await failureOf(() => provider.getQuotes(['VUAA.L'])));
    expectNoKey(await failureOf(() => provider.getCandles('CSPX.L', '5m')));
    expectNoKey(await failureOf(() => provider.getCandles('AAPL', '1d')));
  });

  it('la clave solo viaja en el parámetro apikey (documentado), nunca en cabeceras', async () => {
    const { provider, calls } = setup(serveDaily);
    await provider.getCandles('CSPX.L', '1d');
    const [call] = calls;
    expect(call?.param('apikey')).toBe(key);
    expect([...(call?.headers.entries() ?? [])].join(' ')).not.toContain(key);
  });

  it('el proveedor no la expone al serializarlo ni al inspeccionarlo', () => {
    const { provider } = setup(serveDaily);
    expect(JSON.stringify(provider)).not.toContain(key);
    expect(inspect(provider, { depth: 5, showHidden: true })).not.toContain(key);
    expect(Object.values(provider).join(' ')).not.toContain(key);
  });
});
