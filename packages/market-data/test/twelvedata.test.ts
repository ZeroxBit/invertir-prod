import { TIMEFRAMES, isValidSymbol, sessionDateToUnix, type Timeframe } from '@invertir/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CreditLimiter, TwelveDataProvider, type ProviderErrorContext } from '../src';
import { INTERVAL_MAP } from '../src/twelvedata';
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

/** Proveedor con `fetch` simulado y un limitador holgado, para que no haya esperas. */
function setup(handler: Handler, limiter?: CreditLimiter) {
  const stub = createFetchStub(handler);
  const theLimiter = limiter ?? new CreditLimiter({ perMinute: 800, perDay: 800 });
  const provider = new TwelveDataProvider({
    apiKey: TEST_API_KEY,
    fetch: stub.fetch,
    limiter: theLimiter,
  });
  return { provider, calls: stub.calls, limiter: theLimiter };
}

/** Una cotización de la fixture con otro símbolo. */
function quoteFor(symbol: string) {
  return { ...fixture('quote_single'), symbol };
}

describe('TwelveDataProvider: petición', () => {
  it('autentica con la cabecera Authorization y no pone la clave en la URL', async () => {
    const { provider, calls } = setup(() => jsonResponse(fixture('quote_single')));
    await provider.getQuotes(['AAPL']);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url.origin).toBe('https://api.twelvedata.com');
    expect(call?.url.pathname).toBe('/quote');
    expect(call?.headers.get('authorization')).toBe(`apikey ${TEST_API_KEY}`);
    expect(call?.url.href).not.toContain(TEST_API_KEY);
    expect(call?.signal).toBeDefined();
  });

  it('respeta una baseUrl propia', async () => {
    const stub = createFetchStub(() => jsonResponse(fixture('quote_single')));
    const provider = new TwelveDataProvider({
      apiKey: TEST_API_KEY,
      baseUrl: 'http://localhost:9999/td/',
      fetch: stub.fetch,
      limiter: new CreditLimiter({ perMinute: 8, perDay: 800 }),
    });
    await provider.getQuotes(['AAPL']);
    expect(stub.calls[0]?.url.href.startsWith('http://localhost:9999/td/quote?')).toBe(true);
  });

  it('rechaza una apiKey vacía sin mostrar su valor', () => {
    expect(() => new TwelveDataProvider({ apiKey: '   ' })).toThrow(/apiKey/);
  });

  it('se identifica como twelvedata', () => {
    expect(setup(() => jsonResponse({})).provider.name).toBe('twelvedata');
  });
});

describe('TwelveDataProvider.getQuotes', () => {
  it('mapea la fixture de un símbolo (quote_single)', async () => {
    const { provider, calls, limiter } = setup(() => jsonResponse(fixture('quote_single')));
    const quotes = await provider.getQuotes(['AAPL']);

    expect(calls[0]?.param('symbol')).toBe('AAPL');
    expect(quotes).toEqual([
      {
        symbol: 'AAPL',
        price: 356.12,
        change: -2.42001,
        changePercent: -0.67496193,
        volume: 1236024,
        previousClose: 358.54001,
        dayHigh: 359.39,
        dayLow: 352.21,
        // `last_quote_at` = 1796070600
        updatedAt: '2026-11-30T20:30:00.000Z',
      },
    ]);
    expect(limiter.usage().dayUsed).toBe(1);
  });

  it('mapea la fixture de varios símbolos (quote_multi) en el orden pedido', async () => {
    const { provider, calls, limiter } = setup(() => jsonResponse(fixture('quote_multi')));
    const quotes = await provider.getQuotes(['MSFT', 'SPY']);

    expect(calls[0]?.param('symbol')).toBe('MSFT,SPY');
    expect(quotes.map((q) => q.symbol)).toEqual(['MSFT', 'SPY']);
    expect(quotes[0]).toMatchObject({
      price: 488.2,
      change: -4.65001,
      changePercent: -0.94349316,
      volume: 1040752,
      previousClose: 492.85001,
      dayHigh: 495.85,
      dayLow: 485.81,
      updatedAt: '2026-11-30T20:30:00.000Z',
    });
    expect(quotes[1]).toMatchObject({ price: 733.7, dayLow: 728.945, change: 5.37999 });
    expect(limiter.usage().dayUsed).toBe(2);
  });

  it('devuelve las cotizaciones en el orden pedido aunque la API las ordene distinto', async () => {
    const { provider } = setup(() => jsonResponse(fixture('quote_multi')));
    const quotes = await provider.getQuotes(['SPY', 'MSFT']);
    expect(quotes.map((q) => q.symbol)).toEqual(['SPY', 'MSFT']);
  });

  it('omite las entradas con status error dentro del mapa', async () => {
    const body = {
      ...fixture('quote_multi'),
      ZZZZ: { code: 400, message: '**symbol** not found: ZZZZ', status: 'error' },
    };
    const { provider } = setup(() => jsonResponse(body));
    const quotes = await provider.getQuotes(['MSFT', 'ZZZZ', 'SPY']);
    expect(quotes.map((q) => q.symbol)).toEqual(['MSFT', 'SPY']);
  });

  it('con un solo símbolo inexistente devuelve una lista vacía (err_bad_symbol)', async () => {
    const { provider } = setup(() => jsonResponse(fixture('err_bad_symbol'), { status: 404 }));
    await expect(provider.getQuotes(['ZZZZ'])).resolves.toEqual([]);
  });

  it('con un solo símbolo inexistente y error 400 sobre el símbolo también devuelve vacío', async () => {
    const { provider } = setup(() =>
      jsonResponse(
        { code: 400, message: '**symbol** not found: ZZZZ.', status: 'error' },
        { status: 400 },
      ),
    );
    await expect(provider.getQuotes(['ZZZZ'])).resolves.toEqual([]);
  });

  it('usa timestamp como updatedAt cuando falta last_quote_at', async () => {
    const raw = fixture('quote_single');
    delete raw.last_quote_at;
    const { provider } = setup(() => jsonResponse(raw));
    const [quote] = await provider.getQuotes(['AAPL']);
    expect(quote?.updatedAt).toBe('2026-11-30T14:30:00.000Z'); // timestamp = 1796049000
  });

  it('usa volumen 0 cuando la API no lo trae (divisas)', async () => {
    const raw = { ...fixture('quote_single'), symbol: 'EUR/USD' };
    delete raw.volume;
    const { provider } = setup(() => jsonResponse(raw));
    const [quote] = await provider.getQuotes(['EUR/USD']);
    expect(quote?.volume).toBe(0);
    expect(quote?.symbol).toBe('EUR/USD');
  });

  it('normaliza y deduplica los símbolos pedidos y descarta los inválidos', async () => {
    const { provider, calls } = setup(() => jsonResponse(fixture('quote_multi')));
    await provider.getQuotes([' msft ', 'MSFT', 'spy', '../etc', 'a b?']);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.param('symbol')).toBe('MSFT,SPY');
  });

  it('no llama a la API con una lista vacía', async () => {
    const { provider, calls } = setup(() => jsonResponse({}));
    await expect(provider.getQuotes([])).resolves.toEqual([]);
    await expect(provider.getQuotes(['??'])).resolves.toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('reparte 51 símbolos en 2 llamadas (50 + 1) y cobra 51 créditos', async () => {
    const symbols = Array.from({ length: 51 }, (_, i) => `T${i}`);
    expect(symbols.every(isValidSymbol)).toBe(true);
    const { provider, calls, limiter } = setup((call) => {
      const requested = (call.param('symbol') ?? '').split(',');
      if (requested.length === 1) return jsonResponse(quoteFor(requested[0] as string));
      return jsonResponse(Object.fromEntries(requested.map((s) => [s, quoteFor(s)])));
    });

    const quotes = await provider.getQuotes(symbols);

    expect(calls).toHaveLength(2);
    expect(calls[0]?.param('symbol')?.split(',')).toHaveLength(50);
    expect(calls[1]?.param('symbol')).toBe('T50');
    expect(quotes.map((q) => q.symbol)).toEqual(symbols);
    expect(limiter.usage().dayUsed).toBe(51);
  });

  it('50 símbolos caben en una sola llamada', async () => {
    const symbols = Array.from({ length: 50 }, (_, i) => `T${i}`);
    const { provider, calls } = setup((call) =>
      jsonResponse(
        Object.fromEntries((call.param('symbol') ?? '').split(',').map((s) => [s, quoteFor(s)])),
      ),
    );
    await provider.getQuotes(symbols);
    expect(calls).toHaveLength(1);
  });

  it('con el plan gratuito (8 créditos/min) parte los lotes a 8 y espera al minuto siguiente', async () => {
    const clock = createFakeClock('2026-11-30T15:00:20Z');
    const limiter = new CreditLimiter({
      perMinute: 8,
      perDay: 800,
      now: clock.now,
      sleep: clock.sleep,
    });
    const symbols = Array.from({ length: 13 }, (_, i) => `T${i}`);
    const { provider, calls } = setup(
      (call) =>
        jsonResponse(
          Object.fromEntries((call.param('symbol') ?? '').split(',').map((s) => [s, quoteFor(s)])),
        ),
      limiter,
    );

    const quotes = await provider.getQuotes(symbols);

    expect(quotes).toHaveLength(13);
    expect(calls.map((c) => c.param('symbol')?.split(',').length)).toEqual([8, 5]);
    expect(clock.sleeps).toEqual([40_000]); // de :20 al inicio del minuto siguiente
  });

  it('sincroniza el limitador con la cabecera api-credits-used', async () => {
    const { provider, limiter } = setup(() =>
      jsonResponse(fixture('quote_single'), {
        headers: { 'api-credits-used': '6', 'api-credits-left': '2' },
      }),
    );
    await provider.getQuotes(['AAPL']);
    expect(limiter.usage().minuteUsed).toBe(6);
  });
});

describe('TwelveDataProvider.getQuotes: un lote que falla no deja sin cotización a los demás', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Nueve símbolos y lotes de 3 (límite de 3 créditos por minuto): lotes T0-T2, T3-T5 y T6-T8. */
  const SYMBOLS = Array.from({ length: 9 }, (_, i) => `T${i}`);
  const BATCH_2 = ['T3', 'T4', 'T5'];
  type Reported = ProviderErrorContext & { error: unknown };

  function setupBatches(
    handler: Handler,
    opts: {
      perDay?: number;
      onError?: (error: unknown, context: ProviderErrorContext) => void;
    } = {},
  ) {
    const clock = createFakeClock('2026-11-30T15:00:20Z');
    const reported: Reported[] = [];
    const stub = createFetchStub(handler);
    const provider = new TwelveDataProvider({
      apiKey: TEST_API_KEY,
      fetch: stub.fetch,
      limiter: new CreditLimiter({
        perMinute: 3,
        perDay: opts.perDay ?? 800,
        now: clock.now,
        sleep: clock.sleep,
      }),
      onError:
        opts.onError ??
        ((error, context) => {
          reported.push({ error, ...context });
        }),
    });
    return { provider, calls: stub.calls, reported };
  }

  const requestedIn = (call: RecordedCall) => (call.param('symbol') ?? '').split(',');
  const quotesOf = (call: RecordedCall) =>
    jsonResponse(Object.fromEntries(requestedIn(call).map((s) => [s, quoteFor(s)])));
  const errorBody = (code: number, message = 'mensaje del proveedor') =>
    jsonResponse({ code, message, status: 'error' }, { status: code });

  /** Responde con `failing` a los lotes que empiezan por alguno de esos símbolos; al resto, cotizaciones. */
  function failBatches(failing: Record<string, Handler>): Handler {
    return (call) => failing[requestedIn(call)[0] as string]?.(call) ?? quotesOf(call);
  }

  it('si falla el segundo de tres lotes, se devuelven el primero y el tercero y se avisa', async () => {
    const { provider, calls, reported } = setupBatches(
      failBatches({ T3: () => errorBody(500, 'boom') }),
    );

    const quotes = await provider.getQuotes(SYMBOLS);

    expect(quotes.map((q) => q.symbol)).toEqual(['T0', 'T1', 'T2', 'T6', 'T7', 'T8']);
    expect(calls).toHaveLength(3);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ provider: 'twelvedata', symbols: BATCH_2 });
    expect(reported[0]?.error).toMatchObject({ code: 'provider', retryable: true, status: 500 });
  });

  it('si falla el primero (red), los siguientes se piden y se devuelven en el orden pedido', async () => {
    const { provider, reported } = setupBatches(
      failBatches({
        T0: () => {
          throw new TypeError('fetch failed');
        },
      }),
    );
    const quotes = await provider.getQuotes(SYMBOLS);
    expect(quotes.map((q) => q.symbol)).toEqual(SYMBOLS.slice(3));
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ symbols: ['T0', 'T1', 'T2'] });
    expect(reported[0]?.error).toMatchObject({ code: 'network', retryable: true });
  });

  it('un lote que falla con "no existe" de nivel superior tampoco se confunde con símbolos inexistentes', async () => {
    const { provider, reported } = setupBatches(failBatches({ T3: () => errorBody(404) }));
    const quotes = await provider.getQuotes(SYMBOLS);
    expect(quotes).toHaveLength(6);
    expect(reported[0]).toMatchObject({ symbols: BATCH_2 });
    expect(reported[0]?.error).toMatchObject({ code: 'not_found' });
  });

  it('los símbolos rechazados dentro de un lote (entradas con error) se omiten sin avisar', async () => {
    const rejected = { code: 400, message: '**symbol** not found', status: 'error' };
    const { provider, reported } = setupBatches(
      failBatches({
        T0: () => jsonResponse({ T0: quoteFor('T0'), T1: rejected, T2: quoteFor('T2') }),
        T3: () => jsonResponse({ T3: rejected, T4: rejected, T5: rejected }),
      }),
    );
    const quotes = await provider.getQuotes(SYMBOLS);
    expect(quotes.map((q) => q.symbol)).toEqual(['T0', 'T2', 'T6', 'T7', 'T8']);
    expect(reported).toEqual([]);
  });

  describe.each([
    ['sin cupo diario (budget_exhausted)', 'budget'],
    ['una clave inválida (auth)', 'auth'],
    ['el límite por minuto de la API (rate_limit)', 'rate'],
  ] as const)('con %s', (_name, kind) => {
    it('deja de pedir lotes, devuelve lo obtenido y avisa con los símbolos que faltan', async () => {
      const handler: Handler =
        kind === 'budget'
          ? quotesOf
          : failBatches({ T3: () => errorBody(kind === 'auth' ? 401 : 429, 'stop') });
      // Con 6 créditos al día, el tercer lote (T6-T8) se queda sin cupo en el limitador.
      const { provider, calls, reported } = setupBatches(handler, {
        perDay: kind === 'budget' ? 6 : 800,
      });
      const symbols = [...SYMBOLS, 'T9', 'T10', 'T11'];

      const quotes = await provider.getQuotes(symbols);

      if (kind === 'budget') {
        expect(quotes.map((q) => q.symbol)).toEqual(SYMBOLS.slice(0, 6));
        expect(calls).toHaveLength(2);
        expect(reported[0]).toMatchObject({ symbols: symbols.slice(6) });
        expect(reported[0]?.error).toMatchObject({ code: 'budget_exhausted' });
      } else {
        expect(quotes.map((q) => q.symbol)).toEqual(['T0', 'T1', 'T2']);
        expect(calls).toHaveLength(2); // el primer lote y el que cortó: ni un lote más
        expect(reported[0]).toMatchObject({ symbols: symbols.slice(3) });
        expect(reported[0]?.error).toMatchObject({ code: kind === 'auth' ? 'auth' : 'rate_limit' });
      }
      expect(reported).toHaveLength(1);
    });
  });

  describe('si no se consiguió ninguna cotización', () => {
    it('lanza el error del primer lote (transitorios) y avisa de los demás', async () => {
      const { provider, calls, reported } = setupBatches(() => errorBody(503, 'caído'));
      const error = await failureOf(() => provider.getQuotes(SYMBOLS));
      expect(error).toMatchObject({ code: 'provider', status: 503, retryable: true });
      expect(calls).toHaveLength(3);
      expect(reported.map((r) => r.symbols)).toEqual([BATCH_2, ['T6', 'T7', 'T8']]);
    });

    it('los errores que cortan van antes que los transitorios', async () => {
      const { provider, calls, reported } = setupBatches(
        failBatches({ T0: () => errorBody(503), T3: () => errorBody(401) }),
      );
      const error = await failureOf(() => provider.getQuotes(SYMBOLS));
      expect(error).toMatchObject({ code: 'auth' });
      expect(calls).toHaveLength(2);
      expect(reported).toHaveLength(1);
      expect(reported[0]).toMatchObject({ symbols: ['T0', 'T1', 'T2'] });
      expect(reported[0]?.error).toMatchObject({ code: 'provider' });
    });

    it('con un solo lote que falla lanza su error, sin aviso aparte', async () => {
      const { provider, reported } = setupBatches(() => errorBody(503));
      await failureOf(() => provider.getQuotes(['T0', 'T1']));
      expect(reported).toEqual([]);
    });

    it('si los lotes que respondieron no traían ninguna cotización válida y otro falló, lanza', async () => {
      const rejected = { code: 400, message: 'no', status: 'error' };
      const { provider } = setupBatches(
        failBatches({
          T0: () => jsonResponse({ T0: rejected, T1: rejected, T2: rejected }),
          T3: () => errorBody(503),
        }),
      );
      const error = await failureOf(() => provider.getQuotes(SYMBOLS.slice(0, 6)));
      expect(error).toMatchObject({ code: 'provider' });
    });
  });

  it('un onError que lanza una excepción no rompe las cotizaciones obtenidas', async () => {
    const { provider } = setupBatches(failBatches({ T3: () => errorBody(500) }), {
      onError: () => {
        throw new Error('manejador defectuoso');
      },
    });
    const quotes = await provider.getQuotes(SYMBOLS);
    expect(quotes.map((q) => q.symbol)).toEqual(['T0', 'T1', 'T2', 'T6', 'T7', 'T8']);
  });

  it('sin onError, avisa con console.warn: proveedor, símbolos y código, sin la clave', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const stub = createFetchStub(
      failBatches({ T3: () => errorBody(500, `fallo con la clave ${TEST_API_KEY}`) }),
    );
    const clock = createFakeClock('2026-11-30T15:00:20Z');
    const provider = new TwelveDataProvider({
      apiKey: TEST_API_KEY,
      fetch: stub.fetch,
      limiter: new CreditLimiter({
        perMinute: 3,
        perDay: 800,
        now: clock.now,
        sleep: clock.sleep,
      }),
    });

    const quotes = await provider.getQuotes(SYMBOLS);

    expect(quotes).toHaveLength(6);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain('twelvedata');
    expect(message).toContain('T3, T4, T5');
    expect(message).toContain('provider:');
    expect(message).not.toContain(TEST_API_KEY);
    expect(message).not.toContain('SECRET');
  });

  it('el error que recibe onError tampoco contiene la clave', async () => {
    const { provider, reported } = setupBatches(
      failBatches({ T3: () => errorBody(500, `clave ${TEST_API_KEY}`) }),
    );
    await provider.getQuotes(SYMBOLS);
    expect(JSON.stringify(reported)).not.toContain(TEST_API_KEY);
    expect((reported[0]?.error as Error).message).not.toContain(TEST_API_KEY);
  });
});

describe('TwelveDataProvider.getCandles', () => {
  const ohlc = (c: { open: number; high: number; low: number; close: number }) => c;

  it('mapea ts_1min: números, hora UTC y orden ascendente', async () => {
    const { provider, calls } = setup(() => jsonResponse(fixture('ts_1min')));
    const candles = await provider.getCandles('AAPL', '1m');

    expect(candles).toHaveLength(5);
    expect(candles.map((c) => c.time)).toEqual(
      [24, 25, 26, 27, 28].map((minute) => Date.UTC(2026, 10, 30, 20, minute) / 1000),
    );
    expect(candles[0]).toEqual({
      time: 1796070240,
      open: 355.96,
      high: 356.2,
      low: 355.96,
      close: 356.17,
      volume: 6531,
    });
    expect(candles[4]).toEqual({
      time: 1796070480,
      open: 356.125,
      high: 356.16,
      low: 356.06,
      close: 356.12,
      volume: 4532,
    });

    const [call] = calls;
    expect(call?.url.pathname).toBe('/time_series');
    expect(call?.param('symbol')).toBe('AAPL');
    expect(call?.param('interval')).toBe('1min');
    expect(call?.param('timezone')).toBe('UTC');
    expect(call?.param('outputsize')).toBe('500');
  });

  it('mapea ts_1day: la fecha diaria pasa por sessionDateToUnix (00:00 UTC)', async () => {
    const { provider, calls } = setup(() => jsonResponse(fixture('ts_1day')));
    const candles = await provider.getCandles('AAPL', '1d');

    expect(candles.map((c) => c.time)).toEqual(
      ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-27', '2026-11-30'].map(sessionDateToUnix),
    );
    expect(candles.every((c) => c.time % 86400 === 0)).toBe(true);
    expect(candles[3]).toEqual({
      time: sessionDateToUnix('2026-11-27'),
      open: 358.20999,
      high: 359.5,
      low: 355.64001,
      close: 358.54001,
      volume: 22683900,
    });
    expect(calls[0]?.param('interval')).toBe('1day');
  });

  it('mapea ts_forex_1h: sin volumen en la API, volume = 0', async () => {
    const { provider } = setup(() => jsonResponse(fixture('ts_forex_1h')));
    const candles = await provider.getCandles('EUR/USD', '1h');

    expect(candles.map((c) => c.time)).toEqual(
      [18, 19, 20].map((hour) => Date.UTC(2026, 10, 30, hour) / 1000),
    );
    expect(candles[2]).toEqual({
      time: Date.UTC(2026, 10, 30, 20) / 1000,
      open: 1.0888,
      high: 1.08906,
      low: 1.08852,
      close: 1.0888,
      volume: 0,
    });
  });

  it('mapea ts_crypto_1day: sin volumen, volume = 0, ascendente', async () => {
    const { provider } = setup(() => jsonResponse(fixture('ts_crypto_1day')));
    const candles = await provider.getCandles('BTC/USD', '1d');

    expect(candles.map((c) => c.time)).toEqual(
      ['2026-11-28', '2026-11-29', '2026-11-30'].map(sessionDateToUnix),
    );
    expect(candles.every((c) => c.volume === 0)).toBe(true);
    expect(ohlc(candles[2] as never)).toMatchObject({
      open: 60013.02,
      high: 60652.01,
      low: 57968.47,
      close: 58016.82,
    });
  });

  it.each(['ts_1min', 'ts_1day', 'ts_forex_1h', 'ts_crypto_1day'])(
    'devuelve %s en orden estrictamente ascendente con precios coherentes',
    async (name) => {
      const { provider } = setup(() => jsonResponse(fixture(name)));
      const candles = await provider.getCandles('AAPL', name === 'ts_1min' ? '1m' : '1d');
      for (let i = 1; i < candles.length; i++) {
        expect(candles[i]!.time).toBeGreaterThan(candles[i - 1]!.time);
      }
      for (const c of candles) {
        expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
        expect(c.high).toBeGreaterThanOrEqual(Math.max(c.open, c.close));
        expect(c.volume).toBeGreaterThanOrEqual(0);
      }
    },
  );

  it('mapea todos los timeframes al interval de Twelve Data', async () => {
    const expected: Record<Timeframe, string> = {
      '1m': '1min',
      '5m': '5min',
      '15m': '15min',
      '30m': '30min',
      '1h': '1h',
      '4h': '4h',
      '1d': '1day',
      '1w': '1week',
      '1M': '1month',
    };
    expect(INTERVAL_MAP).toEqual(expected);
    for (const tf of TIMEFRAMES) {
      const { provider, calls } = setup(() => jsonResponse(fixture('ts_1day')));
      await provider.getCandles('AAPL', tf);
      expect(calls[0]?.param('interval')).toBe(expected[tf]);
    }
  });

  it('outputsize = min(limit, 5000)', async () => {
    const { provider, calls } = setup(() => jsonResponse(fixture('ts_1day')));
    await provider.getCandles('AAPL', '1d', { limit: 120 });
    await provider.getCandles('AAPL', '1d', { limit: 5000 });
    await provider.getCandles('AAPL', '1d', { limit: 99_999 });
    await provider.getCandles('AAPL', '1d', { from: new Date('2026-01-01T00:00:00Z') });
    expect(calls.map((c) => c.param('outputsize'))).toEqual(['120', '5000', '5000', '5000']);
  });

  it('envía start_date y end_date en UTC: con hora en intradía y sin ella en el resto', async () => {
    const from = new Date('2026-11-30T14:30:15.900Z');
    const to = new Date('2026-11-30T21:00:00Z');
    const { provider, calls } = setup(() => jsonResponse(fixture('ts_1min')));
    await provider.getCandles('AAPL', '5m', { from, to });
    await provider.getCandles('AAPL', '1d', { from, to });
    await provider.getCandles('AAPL', '1d');

    expect(calls[0]?.param('start_date')).toBe('2026-11-30 14:30:15');
    expect(calls[0]?.param('end_date')).toBe('2026-11-30 21:00:00');
    expect(calls[1]?.param('start_date')).toBe('2026-11-30');
    expect(calls[1]?.param('end_date')).toBe('2026-11-30');
    expect(calls[2]?.param('start_date')).toBeUndefined();
    expect(calls[2]?.param('end_date')).toBeUndefined();
  });

  it('gasta 1 crédito por llamada', async () => {
    const { provider, limiter } = setup(() => jsonResponse(fixture('ts_1day')));
    await provider.getCandles('AAPL', '1d');
    expect(limiter.usage().dayUsed).toBe(1);
  });

  it('recorta a limit si la API devuelve más velas de las pedidas', async () => {
    const { provider } = setup(() => jsonResponse(fixture('ts_1day')));
    const candles = await provider.getCandles('AAPL', '1d', { limit: 2 });
    expect(candles.map((c) => c.time)).toEqual(['2026-11-27', '2026-11-30'].map(sessionDateToUnix));
  });

  it('descarta las filas incompletas o con fecha inválida y los duplicados', async () => {
    const good = { datetime: '2026-11-30', open: '1', high: '2', low: '0.5', close: '1.5' };
    const { provider } = setup(() =>
      jsonResponse({
        values: [
          good,
          good,
          { ...good, datetime: '2026-02-30' },
          { ...good, datetime: 'ayer' },
          { ...good, close: '' },
          { datetime: '2026-11-27' },
        ],
        status: 'ok',
      }),
    );
    const candles = await provider.getCandles('AAPL', '1d');
    expect(candles).toEqual([
      { time: sessionDateToUnix('2026-11-30'), open: 1, high: 2, low: 0.5, close: 1.5, volume: 0 },
    ]);
  });

  it('una respuesta sin values es una lista vacía', async () => {
    const { provider } = setup(() => jsonResponse({ meta: {}, status: 'ok' }));
    await expect(provider.getCandles('AAPL', '1d')).resolves.toEqual([]);
  });

  it('un rango sin datos (400 "No data is available") es una lista vacía', async () => {
    const { provider } = setup(() =>
      jsonResponse(
        { code: 400, message: 'No data is available on the specified dates.', status: 'error' },
        { status: 400 },
      ),
    );
    await expect(provider.getCandles('AAPL', '1d')).resolves.toEqual([]);
  });

  it('un símbolo inexistente lanza not_found (err_bad_symbol)', async () => {
    const { provider } = setup(() => jsonResponse(fixture('err_bad_symbol')));
    await expect(provider.getCandles('ZZZZ', '1d')).rejects.toMatchObject({
      code: 'not_found',
      retryable: false,
    });
  });

  it('rechaza parámetros inválidos sin llamar a la API', async () => {
    const { provider, calls } = setup(() => jsonResponse(fixture('ts_1day')));
    await expect(provider.getCandles('../x', '1d')).rejects.toMatchObject({ code: 'bad_request' });
    await expect(provider.getCandles('AAPL', '2d' as Timeframe)).rejects.toMatchObject({
      code: 'bad_request',
    });
    await expect(provider.getCandles('AAPL', '1d', { limit: 0 })).rejects.toMatchObject({
      code: 'bad_request',
    });
    await expect(provider.getCandles('AAPL', '1d', { limit: 1.5 })).rejects.toMatchObject({
      code: 'bad_request',
    });
    await expect(provider.getCandles('AAPL', '1d', { from: new Date('x') })).rejects.toMatchObject({
      code: 'bad_request',
    });
    expect(calls).toHaveLength(0);
  });
});

describe('TwelveDataProvider.listInstruments', () => {
  const stocksRows = [...fixture('stocks_aapl').data, ...fixture('stocks_page').data];

  /** Servidor simulado del catálogo con las fixtures reales. */
  function catalogHandler(
    overrides: Partial<
      Record<'stocks' | 'etfs' | 'forexUsd' | 'forexMxn' | 'crypto', unknown>
    > = {},
  ): Handler {
    return (call) => {
      switch (call.url.pathname) {
        case '/stocks':
          return jsonResponse(overrides.stocks ?? { data: stocksRows, status: 'ok' });
        case '/etfs':
          return jsonResponse(overrides.etfs ?? fixture('etf_spy'));
        case '/forex_pairs':
          return jsonResponse(
            call.param('symbol') === 'USD/MXN'
              ? (overrides.forexMxn ?? {
                  data: [
                    {
                      symbol: 'USD/MXN',
                      currency_group: 'Exotic',
                      currency_base: 'US Dollar',
                      currency_quote: 'Mexican Peso',
                    },
                  ],
                  status: 'ok',
                })
              : (overrides.forexUsd ?? fixture('forex_pairs')),
          );
        case '/cryptocurrencies':
          return jsonResponse(overrides.crypto ?? fixture('crypto'));
        default:
          return jsonResponse(
            { code: 404, message: 'no existe', status: 'error' },
            { status: 404 },
          );
      }
    };
  }

  it('construye el catálogo con las fixtures y sin gastar créditos', async () => {
    const { provider, calls, limiter } = setup(catalogHandler());
    const instruments = await provider.listInstruments();

    expect(calls.map((c) => `${c.url.pathname}?${c.url.searchParams.toString()}`)).toEqual([
      '/stocks?country=United+States',
      '/etfs?country=United+States',
      '/forex_pairs?currency_quote=USD',
      '/forex_pairs?symbol=USD%2FMXN',
      '/cryptocurrencies?currency_quote=USD',
    ]);
    expect(limiter.usage()).toMatchObject({ minuteUsed: 0, dayUsed: 0 });

    expect(instruments.map((i) => i.symbol)).toEqual([
      'AAPL',
      'A',
      'AA',
      'AAC',
      'SPY',
      'EUR/USD',
      'USD/MXN',
      'BTC/USD',
    ]);
    const bySymbol = new Map(instruments.map((i) => [i.symbol, i]));
    expect(bySymbol.get('AAPL')).toEqual({
      symbol: 'AAPL',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      type: 'stock',
      currency: 'USD',
      country: 'United States',
      micCode: 'XNGS',
    });
    expect(bySymbol.get('AA')).toMatchObject({
      name: 'Alcoa Corporation',
      exchange: 'NYSE',
      type: 'stock',
      micCode: 'XNYS',
    });
    // Las divisas y la cripto no tienen MIC.
    expect(bySymbol.get('EUR/USD')).not.toHaveProperty('micCode');
    expect(bySymbol.get('BTC/USD')).not.toHaveProperty('micCode');
    expect(bySymbol.get('EUR/USD')).toEqual({
      symbol: 'EUR/USD',
      name: 'Euro / US Dollar',
      exchange: 'FOREX',
      type: 'forex',
      currency: 'USD',
    });
    expect(bySymbol.get('USD/MXN')).toMatchObject({
      type: 'forex',
      exchange: 'FOREX',
      currency: 'MXN',
    });
    expect(bySymbol.get('BTC/USD')).toEqual({
      symbol: 'BTC/USD',
      name: 'Bitcoin / US Dollar',
      exchange: 'CRYPTO',
      type: 'crypto',
      currency: 'USD',
    });
  });

  it('deduplica el ETF de varias bolsas prefiriendo la principal de EE.UU. (etf_spy)', async () => {
    const { provider } = setup(catalogHandler());
    const instruments = await provider.listInstruments();
    const spy = instruments.filter((i) => i.symbol === 'SPY');

    // La fixture trae SPY en IEX (primero), NYSE Arca, ASX, BMV, BCBA y CXA.
    expect(spy).toHaveLength(1);
    expect(spy[0]).toEqual({
      symbol: 'SPY',
      name: 'State Street SPDR S&P 500 ETF Trust',
      exchange: 'NYSE',
      type: 'etf',
      currency: 'USD',
      country: 'United States',
      micCode: 'ARCX',
    });
  });

  it('mapea el micCode de cada acción y ETF (mic_code de /stocks y /etfs)', async () => {
    const { provider } = setup(catalogHandler());
    const instruments = await provider.listInstruments();
    const mics = Object.fromEntries(
      instruments
        .filter((i) => i.type === 'stock' || i.type === 'etf')
        .map((i) => [i.symbol, i.micCode]),
    );
    expect(mics).toEqual({ AAPL: 'XNGS', A: 'XNYS', AA: 'XNYS', AAC: 'XNYS', SPY: 'ARCX' });
  });

  it('descarta el isin request_access_via_add_ons y conserva uno real', async () => {
    const { provider } = setup(
      catalogHandler({
        stocks: {
          data: [
            ...stocksRows,
            {
              symbol: 'MSFT',
              name: 'Microsoft',
              currency: 'USD',
              exchange: 'NASDAQ',
              mic_code: 'XNGS',
              country: 'United States',
              isin: 'US5949181045',
            },
          ],
        },
      }),
    );
    const instruments = await provider.listInstruments();
    expect(instruments.find((i) => i.symbol === 'AAPL')).not.toHaveProperty('isin');
    expect(instruments.some((i) => 'isin' in i && i.isin === 'request_access_via_add_ons')).toBe(
      false,
    );
    expect(instruments.find((i) => i.symbol === 'MSFT')?.isin).toBe('US5949181045');
  });

  it('descarta símbolos que no pasan isValidSymbol', async () => {
    const row = (symbol: string) => ({
      symbol,
      name: symbol,
      currency: 'USD',
      exchange: 'NYSE',
      mic_code: 'XNYS',
      country: 'United States',
    });
    const { provider } = setup(
      catalogHandler({
        stocks: {
          data: [
            row('BRK.B'),
            row('lower'),
            row('HAS SPACE'),
            row('$DOLLAR'),
            row('A..B'),
            row('X'.repeat(21)),
            row(''),
            { name: 'sin símbolo' },
          ],
        },
      }),
    );
    const symbols = (await provider.listInstruments()).map((i) => i.symbol);
    expect(symbols).toContain('BRK.B');
    for (const bad of ['lower', 'HAS SPACE', '$DOLLAR', 'A..B', 'X'.repeat(21), '']) {
      expect(symbols).not.toContain(bad);
    }
    expect(symbols.every(isValidSymbol)).toBe(true);
  });

  it('solo admite los MIC permitidos: descarta OTC, IEX y bolsas menores', async () => {
    const row = (mic: string, exchange: string, symbol = 'XYZ', country = 'United States') => ({
      symbol,
      name: `${symbol} en ${exchange}`,
      currency: 'USD',
      exchange,
      mic_code: mic,
      country,
    });
    const allowed = ['XNYS', 'XNAS', 'XNGS', 'XNMS', 'XNCM', 'ARCX', 'BATS', 'XASE'];
    const rejected = ['IEXG', 'OTCM', 'PINX', 'OTCB', 'OTCQ', 'PSGM', 'EXPM', 'XLON', 'XOTC', ''];
    const { provider } = setup(
      catalogHandler({
        stocks: {
          data: [
            ...allowed.map((mic) => row(mic, `EXCH_${mic}`, `OK${mic}`)),
            ...rejected.map((mic) => row(mic, `EXCH_${mic}`, `NO${mic || 'VACIO'}`)),
            {
              symbol: 'SINMIC',
              name: 'sin mic',
              currency: 'USD',
              exchange: 'NYSE',
              country: 'United States',
            },
          ],
        },
        etfs: { data: [row('IEXG', 'IEX', 'ETFIEX', ''), row('XASE', 'NYSE American', 'ETFASE')] },
      }),
    );
    const symbols = (await provider.listInstruments())
      .filter((i) => i.type === 'stock' || i.type === 'etf')
      .map((i) => i.symbol);

    expect(symbols).toEqual([...allowed.map((mic) => `OK${mic}`), 'ETFASE']);
  });

  it('prefiere una bolsa de listado principal sobre BATS y, a igualdad, deja la primera', async () => {
    const row = (mic: string, exchange: string) => ({
      symbol: 'XYZ',
      name: `XYZ en ${exchange}`,
      currency: 'USD',
      exchange,
      mic_code: mic,
      country: 'United States',
    });
    const only = (rows: unknown[]) => catalogHandler({ stocks: { data: rows } });

    for (const [rows, expected] of [
      [[row('IEXG', 'IEX'), row('OTCM', 'OTC'), row('XNAS', 'NASDAQ')], 'NASDAQ'],
      [[row('OTCM', 'OTC'), row('ARCX', 'NYSE')], 'NYSE'],
      [[row('XNYS', 'NYSE'), row('XNAS', 'NASDAQ')], 'NYSE'],
      [[row('BATS', 'BATS'), row('XNCM', 'NASDAQ')], 'NASDAQ'],
      [[row('XASE', 'NYSE American'), row('BATS', 'BATS')], 'NYSE American'],
      [[row('BATS', 'BATS'), row('IEXG', 'IEX')], 'BATS'],
    ] as const) {
      const { provider } = setup(only([...rows]));
      const found = (await provider.listInstruments()).filter((i) => i.symbol === 'XYZ');
      expect(found).toHaveLength(1);
      expect(found[0]?.exchange).toBe(expected);
    }
  });

  it('un valor que solo cotiza en OTC, IEX u otra bolsa menor no entra en el catálogo', async () => {
    const row = (mic: string, exchange: string) => ({
      symbol: 'XYZ',
      name: 'XYZ',
      currency: 'USD',
      exchange,
      mic_code: mic,
      country: 'United States',
    });
    for (const rows of [[row('OTCM', 'OTC'), row('IEXG', 'IEX')], [row('PINX', 'OTC')]]) {
      const { provider } = setup(catalogHandler({ stocks: { data: rows } }));
      expect((await provider.listInstruments()).map((i) => i.symbol)).not.toContain('XYZ');
    }
  });

  it('descarta los valores que solo cotizan en bolsas de otros países', async () => {
    const { provider } = setup(
      catalogHandler({
        stocks: {
          data: [
            {
              symbol: 'ONLYUK',
              name: 'Solo Reino Unido',
              currency: 'GBP',
              exchange: 'LSE',
              mic_code: 'XLON',
              country: 'United Kingdom',
            },
          ],
        },
      }),
    );
    expect((await provider.listInstruments()).map((i) => i.symbol)).not.toContain('ONLYUK');
  });

  it('solo incluye divisas contra USD (y USD/MXN) y cripto contra USD', async () => {
    const { provider } = setup(
      catalogHandler({
        forexUsd: {
          data: [
            { symbol: 'EUR/USD', currency_base: 'Euro', currency_quote: 'US Dollar' },
            { symbol: 'EUR/GBP', currency_base: 'Euro', currency_quote: 'British Pound' },
            { symbol: 'GBP/USD', currency_base: 'British Pound', currency_quote: 'US Dollar' },
          ],
        },
        forexMxn: {
          data: [
            { symbol: 'USD/MXN', currency_base: 'US Dollar', currency_quote: 'Mexican Peso' },
            { symbol: 'EUR/MXN', currency_base: 'Euro', currency_quote: 'Mexican Peso' },
          ],
        },
        crypto: {
          data: [
            { symbol: 'BTC/USD', currency_base: 'Bitcoin', currency_quote: 'US Dollar' },
            { symbol: 'BTC/EUR', currency_base: 'Bitcoin', currency_quote: 'Euro' },
            { symbol: 'ETH/USD', currency_base: 'Ethereum', currency_quote: 'US Dollar' },
          ],
        },
      }),
    );
    const symbols = (await provider.listInstruments()).map((i) => i.symbol);
    expect(symbols).toContain('EUR/USD');
    expect(symbols).toContain('GBP/USD');
    expect(symbols).toContain('USD/MXN');
    expect(symbols).toContain('ETH/USD');
    expect(symbols).not.toContain('EUR/GBP');
    expect(symbols).not.toContain('EUR/MXN');
    expect(symbols).not.toContain('BTC/EUR');
  });

  it('propaga los errores del proveedor', async () => {
    const { provider } = setup((call) =>
      call.url.pathname === '/etfs'
        ? jsonResponse({ code: 403, message: 'plan', status: 'error' }, { status: 403 })
        : catalogHandler()(call),
    );
    await expect(provider.listInstruments()).rejects.toMatchObject({ code: 'plan' });
  });
});

describe('TwelveDataProvider.searchInstruments', () => {
  it('filtra symbol_search a EE.UU. y no consume créditos', async () => {
    const { provider, calls, limiter } = setup(() => jsonResponse(fixture('symbol_search')));
    const results = await provider.searchInstruments('AAPL');

    // La fixture trae AAPL en NASDAQ y valores de Reino Unido, Colombia, Alemania y México.
    expect(results).toEqual([
      {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        type: 'stock',
        currency: 'USD',
        micCode: 'XNGS',
      },
    ]);
    expect(calls[0]?.url.pathname).toBe('/symbol_search');
    expect(calls[0]?.param('symbol')).toBe('AAPL');
    expect(limiter.usage().dayUsed).toBe(0);
  });

  it('incluye divisas y cripto del catálogo, ETF y respeta el orden y el límite', async () => {
    const row = (over: Record<string, unknown>) => ({
      instrument_name: 'X',
      exchange: '',
      mic_code: '',
      country: '',
      currency: 'USD',
      ...over,
    });
    const body = {
      data: [
        row({
          symbol: 'BTC/USD',
          instrument_name: 'Bitcoin / US Dollar',
          instrument_type: 'Digital Currency',
        }),
        row({ symbol: 'BTC/EUR', instrument_type: 'Digital Currency' }),
        row({
          symbol: 'EUR/USD',
          instrument_name: 'Euro / US Dollar',
          instrument_type: 'Physical Currency',
        }),
        row({ symbol: 'EUR/GBP', instrument_type: 'Physical Currency' }),
        row({
          symbol: 'SPY',
          instrument_name: 'SPDR',
          exchange: 'IEX',
          mic_code: 'IEXG',
          instrument_type: 'ETF',
        }),
        row({
          symbol: 'SPY',
          instrument_name: 'SPDR',
          exchange: 'NYSE',
          mic_code: 'ARCX',
          instrument_type: 'ETF',
          country: 'United States',
        }),
        row({ symbol: 'SPX', instrument_type: 'Index', country: 'United States' }),
        row({ symbol: 'ABC', instrument_type: 'Common Stock', country: 'Canada' }),
        row({ symbol: 'bad sym', instrument_type: 'Common Stock', country: 'United States' }),
        row({
          symbol: 'KO',
          instrument_name: 'Coca-Cola',
          exchange: 'NYSE',
          mic_code: 'XNYS',
          instrument_type: 'Common Stock',
          country: 'United States',
        }),
      ],
      status: 'ok',
    };
    const { provider } = setup(() => jsonResponse(body));

    const all = await provider.searchInstruments('x', 50);
    expect(
      all.map((r) => `${r.symbol}:${r.type}:${r.exchange}:${r.currency}:${r.micCode ?? '-'}`),
    ).toEqual([
      'BTC/USD:crypto:CRYPTO:USD:-',
      'EUR/USD:forex:FOREX:USD:-',
      'SPY:etf:NYSE:USD:ARCX',
      'KO:stock:NYSE:USD:XNYS',
    ]);
    expect(await provider.searchInstruments('x', 2)).toHaveLength(2);
  });

  it('excluye OTC, IEX y bolsas menores de la búsqueda y admite NYSE American', async () => {
    const row = (symbol: string, mic: string, exchange: string) => ({
      symbol,
      instrument_name: symbol,
      exchange,
      mic_code: mic,
      instrument_type: 'Common Stock',
      country: 'United States',
      currency: 'USD',
    });
    const { provider } = setup(() =>
      jsonResponse({
        data: [
          row('AAA', 'OTCM', 'OTC'),
          row('BBB', 'PINX', 'OTC'),
          row('CCC', 'IEXG', 'IEX'),
          row('DDD', 'XASE', 'NYSE American'),
          row('EEE', 'BATS', 'BATS'),
          row('FFF', 'XNMS', 'NASDAQ'),
          { ...row('GGG', '', 'NYSE') },
        ],
      }),
    );
    const results = await provider.searchInstruments('x', 50);
    expect(results.map((r) => `${r.symbol}:${r.micCode}`)).toEqual([
      'DDD:XASE',
      'EEE:BATS',
      'FFF:XNMS',
    ]);
  });

  it('una búsqueda vacía no llama a la API', async () => {
    const { provider, calls } = setup(() => jsonResponse({ data: [] }));
    await expect(provider.searchInstruments('   ')).resolves.toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('rechaza un límite inválido', async () => {
    const { provider } = setup(() => jsonResponse({ data: [] }));
    await expect(provider.searchInstruments('aapl', 0)).rejects.toMatchObject({
      code: 'bad_request',
    });
  });
});
