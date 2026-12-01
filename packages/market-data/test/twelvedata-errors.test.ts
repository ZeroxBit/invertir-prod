import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import { CreditLimiter, MarketDataError, TwelveDataProvider } from '../src';
import {
  TEST_API_KEY,
  createFakeClock,
  createFetchStub,
  fixture,
  jsonResponse,
  type RecordedCall,
} from './helpers';

type Handler = (call: RecordedCall) => Response | Promise<Response>;

function setup(
  handler: Handler,
  opts: { timeoutMs?: number; limiter?: CreditLimiter; apiKey?: string } = {},
) {
  const stub = createFetchStub(handler);
  const provider = new TwelveDataProvider({
    apiKey: opts.apiKey ?? TEST_API_KEY,
    fetch: stub.fetch,
    limiter: opts.limiter ?? new CreditLimiter({ perMinute: 800, perDay: 800 }),
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
  });
  return { provider, calls: stub.calls };
}

/** Llama a un método que debe fallar y devuelve el error. */
async function failure(run: () => Promise<unknown>): Promise<MarketDataError> {
  const error = await run().then(
    () => {
      throw new Error('se esperaba un error');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(MarketDataError);
  return error as MarketDataError;
}

const errorBody = (code: number, message = 'mensaje del proveedor') => ({
  code,
  message,
  status: 'error',
});

describe('TwelveDataProvider: errores', () => {
  describe.each([
    [429, 'rate_limit', true],
    [401, 'auth', false],
    [403, 'plan', false],
    [404, 'not_found', false],
    [400, 'bad_request', false],
    [500, 'provider', true],
    [503, 'provider', true],
    [418, 'provider', false],
    [402, 'provider', false],
  ] as const)('código %i', (status, code, retryable) => {
    it(`HTTP ${status} con cuerpo de error → ${code} (retryable: ${retryable})`, async () => {
      const { provider } = setup(() => jsonResponse(errorBody(status), { status }));
      const error = await failure(() => provider.getCandles('AAPL', '1d'));
      expect(error).toMatchObject({ code, retryable, status });
    });

    it(`HTTP 200 con {code: ${status}, status: 'error'} → ${code}`, async () => {
      const { provider } = setup(() => jsonResponse(errorBody(status)));
      const error = await failure(() => provider.getCandles('AAPL', '1d'));
      expect(error).toMatchObject({ code, retryable, status });
    });

    it(`HTTP ${status} sin cuerpo JSON → ${code}`, async () => {
      const { provider } = setup(
        () =>
          new Response('<html>Bad gateway</html>', {
            status,
            headers: { 'content-type': 'text/html' },
          }),
      );
      const error = await failure(() => provider.getCandles('AAPL', '1d'));
      expect(error).toMatchObject({ code, retryable });
    });
  });

  it('el code del cuerpo manda sobre el estado HTTP', async () => {
    const { provider } = setup(() => jsonResponse(errorBody(429), { status: 200 }));
    expect(await failure(() => provider.getCandles('AAPL', '1d'))).toMatchObject({
      code: 'rate_limit',
    });
  });

  it('la forma de error de la fixture err_bad_symbol es not_found', async () => {
    const { provider } = setup(() => jsonResponse(fixture('err_bad_symbol')));
    expect(await failure(() => provider.getCandles('ZZZZ', '1d'))).toMatchObject({
      code: 'not_found',
    });
  });

  it('incluye el mensaje del proveedor y la ruta, sin la URL completa', async () => {
    const { provider } = setup(() => jsonResponse(errorBody(429, 'out of credits')));
    const error = await failure(() => provider.getCandles('AAPL', '1d'));
    expect(error.message).toContain('429');
    expect(error.message).toContain('/time_series');
    expect(error.message).toContain('out of credits');
    expect(error.message).not.toContain('api.twelvedata.com');
  });

  it('un 200 con cuerpo que no es JSON es un error provider', async () => {
    const { provider } = setup(() => new Response('no soy json', { status: 200 }));
    expect(await failure(() => provider.getCandles('AAPL', '1d'))).toMatchObject({
      code: 'provider',
    });
  });

  it('los errores en las rutas de catálogo y búsqueda también se traducen', async () => {
    const { provider } = setup(() => jsonResponse(errorBody(401), { status: 401 }));
    expect(await failure(() => provider.listInstruments())).toMatchObject({ code: 'auth' });
    expect(await failure(() => provider.searchInstruments('aapl'))).toMatchObject({ code: 'auth' });
    expect(await failure(() => provider.getQuotes(['AAPL']))).toMatchObject({ code: 'auth' });
  });

  it('con varios símbolos un error de nivel superior se propaga (no se confunde con "no existe")', async () => {
    const { provider } = setup(() => jsonResponse(errorBody(404), { status: 404 }));
    expect(await failure(() => provider.getQuotes(['AAPL', 'MSFT']))).toMatchObject({
      code: 'not_found',
    });
  });

  it('con un solo símbolo, 429, 401 y 403 no se confunden con "símbolo inexistente"', async () => {
    for (const status of [429, 401, 403, 500]) {
      const { provider } = setup(() => jsonResponse(errorBody(status), { status }));
      await failure(() => provider.getQuotes(['AAPL']));
    }
  });

  describe('red y tiempo de espera', () => {
    it('un fallo de red es network y reintentable', async () => {
      const { provider } = setup(() => {
        throw new TypeError('fetch failed');
      });
      const error = await failure(() => provider.getQuotes(['AAPL']));
      expect(error).toMatchObject({ code: 'network', retryable: true });
      expect(error.message).toContain('fetch failed');
    });

    it('un rechazo que no es un Error también es network', async () => {
      const { provider } = setup(() => Promise.reject('boom'));
      expect(await failure(() => provider.getQuotes(['AAPL']))).toMatchObject({
        code: 'network',
        retryable: true,
      });
    });

    it('se agota el tiempo de espera (AbortSignal.timeout) → network reintentable', async () => {
      // Un servidor que nunca responde: solo termina cuando salta la señal de tiempo.
      const { provider, calls } = setup(
        (call) =>
          new Promise<Response>((_resolve, reject) => {
            call.signal?.addEventListener('abort', () => reject(call.signal?.reason));
          }),
        { timeoutMs: 25 },
      );
      const error = await failure(() => provider.getCandles('AAPL', '1d'));
      expect(error).toMatchObject({ code: 'network', retryable: true });
      expect(error.message).toMatch(/tiempo de espera agotado \(25 ms\)/i);
      expect(calls).toHaveLength(1);
    });

    it('un AbortError (señal abortada por otro motivo) también es network', async () => {
      const { provider } = setup(() => {
        throw new DOMException('abortado', 'AbortError');
      });
      expect(await failure(() => provider.getQuotes(['AAPL']))).toMatchObject({
        code: 'network',
        retryable: true,
      });
    });

    it('el tiempo de espera cubre también la lectura del cuerpo', async () => {
      const { provider } = setup(
        (call) => {
          const body = new ReadableStream({
            start(controller) {
              call.signal?.addEventListener('abort', () => controller.error(call.signal?.reason));
            },
          });
          return new Response(body, { status: 200 });
        },
        { timeoutMs: 25 },
      );
      expect(await failure(() => provider.getCandles('AAPL', '1d'))).toMatchObject({
        code: 'network',
      });
    });
  });

  describe('cupo de créditos', () => {
    it('con el cupo diario agotado lanza budget_exhausted sin llamar a la API', async () => {
      const clock = createFakeClock('2026-11-30T15:00:00Z');
      const limiter = new CreditLimiter({
        perMinute: 8,
        perDay: 2,
        now: clock.now,
        sleep: clock.sleep,
      });
      const { provider, calls } = setup(() => jsonResponse(fixture('ts_1day')), { limiter });

      await provider.getCandles('AAPL', '1d');
      await provider.getCandles('MSFT', '1d');
      const error = await failure(() => provider.getCandles('SPY', '1d'));

      expect(error).toMatchObject({ code: 'budget_exhausted', retryable: false });
      expect(calls).toHaveLength(2);
    });

    it('espera al minuto siguiente cuando se agota el cupo del minuto', async () => {
      const clock = createFakeClock('2026-11-30T15:00:45Z');
      const limiter = new CreditLimiter({
        perMinute: 2,
        perDay: 800,
        now: clock.now,
        sleep: clock.sleep,
      });
      const { provider, calls } = setup(() => jsonResponse(fixture('ts_1day')), { limiter });

      for (const symbol of ['AAPL', 'MSFT', 'SPY']) await provider.getCandles(symbol, '1d');

      expect(calls).toHaveLength(3);
      expect(clock.sleeps).toEqual([15_000]);
    });

    it('el catálogo y la búsqueda no esperan aunque el cupo esté agotado', async () => {
      const clock = createFakeClock('2026-11-30T15:00:45Z');
      const limiter = new CreditLimiter({
        perMinute: 1,
        perDay: 1,
        now: clock.now,
        sleep: clock.sleep,
      });
      await limiter.acquire(1);
      const { provider } = setup(() => jsonResponse({ data: [], status: 'ok' }), { limiter });

      await provider.searchInstruments('aapl');
      await provider.listInstruments();
      expect(clock.sleeps).toEqual([]);
    });
  });

  describe('la clave de API nunca aparece', () => {
    const key = TEST_API_KEY;

    /** Comprueba que el error no deja ver la clave por ningún camino. */
    function expectNoKey(error: MarketDataError) {
      for (const text of [
        error.message,
        String(error),
        error.stack ?? '',
        JSON.stringify(error),
        JSON.stringify({ ...error }),
        inspect(error, { depth: 5 }),
      ]) {
        expect(text).not.toContain(key);
        expect(text).not.toContain('SECRET');
      }
      expect(error.cause).toBeUndefined();
    }

    const scenarios: Array<[string, Handler]> = [
      ['429', () => jsonResponse(errorBody(429), { status: 429 })],
      [
        '401 que repite la clave en el mensaje',
        () => jsonResponse(errorBody(401, `apikey ${key} is invalid`), { status: 401 }),
      ],
      ['403', () => jsonResponse(errorBody(403), { status: 403 })],
      [
        '404',
        () =>
          jsonResponse(errorBody(404, `symbol not found; Authorization: apikey ${key}`), {
            status: 404,
          }),
      ],
      ['400', () => jsonResponse(errorBody(400), { status: 400 })],
      ['500 sin JSON', () => new Response(`boom ${key}`, { status: 500 })],
      ['200 que no es JSON', () => new Response(`eco ${key}`, { status: 200 })],
      [
        'fallo de red cuyo mensaje contiene la clave',
        () => {
          throw new TypeError(`fetch failed for header Authorization: apikey ${key}`);
        },
      ],
    ];

    it.each(scenarios)('en el error de %s', async (_name, handler) => {
      const { provider } = setup(handler);
      expectNoKey(await failure(() => provider.getCandles('AAPL', '1d')));
      expectNoKey(await failure(() => provider.getQuotes(['AAPL', 'MSFT'])));
      expectNoKey(await failure(() => provider.listInstruments()));
      expectNoKey(await failure(() => provider.searchInstruments('aapl')));
    });

    it('en el error de tiempo de espera', async () => {
      const { provider } = setup(
        (call) =>
          new Promise<Response>((_resolve, reject) => {
            call.signal?.addEventListener('abort', () => reject(call.signal?.reason));
          }),
        { timeoutMs: 10 },
      );
      expectNoKey(await failure(() => provider.getQuotes(['AAPL', 'MSFT'])));
    });

    it('en el error de cupo agotado', async () => {
      const limiter = new CreditLimiter({ perMinute: 8, perDay: 1 });
      await limiter.acquire(1);
      const { provider } = setup(() => jsonResponse(fixture('ts_1day')), { limiter });
      expectNoKey(await failure(() => provider.getCandles('AAPL', '1d')));
    });

    it('la clave solo viaja en la cabecera, nunca en la URL ni en el cuerpo', async () => {
      const { provider, calls } = setup((call) => {
        return call.url.pathname === '/quote'
          ? jsonResponse(fixture('quote_single'))
          : jsonResponse(fixture('ts_1day'));
      });
      await provider.getQuotes(['AAPL']);
      await provider.getCandles('AAPL', '1d', { from: new Date('2026-01-01T00:00:00Z') });
      await provider.searchInstruments('aapl').catch(() => undefined);
      for (const call of calls) {
        expect(call.url.href).not.toContain(key);
        expect(call.headers.get('authorization')).toBe(`apikey ${key}`);
      }
    });

    it('el proveedor no la expone al serializarlo ni al inspeccionarlo', () => {
      const { provider } = setup(() => jsonResponse({}));
      expect(JSON.stringify(provider)).not.toContain(key);
      expect(inspect(provider, { depth: 5, showHidden: true })).not.toContain(key);
      expect(Object.values(provider).join(' ')).not.toContain(key);
    });

    it('el error de construcción con apiKey vacía no menciona valores', () => {
      expect(() => new TwelveDataProvider({ apiKey: '' })).toThrow('apiKey');
    });
  });
});

describe('MarketDataError', () => {
  it('deduce retryable del código si no se indica', () => {
    expect(new MarketDataError('rate_limit', 'x').retryable).toBe(true);
    expect(new MarketDataError('network', 'x').retryable).toBe(true);
    for (const code of [
      'budget_exhausted',
      'auth',
      'plan',
      'not_found',
      'bad_request',
      'provider',
    ] as const) {
      expect(new MarketDataError(code, 'x').retryable).toBe(false);
    }
  });

  it('permite sobrescribir retryable y guarda el estado HTTP', () => {
    const error = new MarketDataError('provider', 'x', { retryable: true, status: 503 });
    expect(error).toMatchObject({ retryable: true, status: 503, name: 'MarketDataError' });
    expect(error).toBeInstanceOf(Error);
  });
});
