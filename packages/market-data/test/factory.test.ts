import { MAX_SYMBOLS_PER_REQUEST, isValidSymbol } from '@invertir/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_CREDITS_PER_DAY,
  DEFAULT_CREDITS_PER_MINUTE,
  DEFAULT_TRACKED_SYMBOLS,
  MARKET_DATA_PROVIDER_NAMES,
  MockMarketDataProvider,
  RoutingMarketDataProvider,
  TwelveDataProvider,
  createMarketDataProvider,
  parseTrackedSymbols,
} from '../src';
import {
  TEST_API_KEY,
  createFakeClock,
  createFetchStub,
  failureOf,
  fixture,
  jsonResponse,
} from './helpers';

describe('createMarketDataProvider', () => {
  it('por defecto (sin variables) devuelve el mock', () => {
    const provider = createMarketDataProvider({});
    expect(provider).toBeInstanceOf(MockMarketDataProvider);
    expect(provider.name).toBe('mock');
  });

  it.each(['mock', 'MOCK', '  Mock  ', ''])('MARKET_DATA_PROVIDER=%j da el mock', (value) => {
    expect(createMarketDataProvider({ MARKET_DATA_PROVIDER: value })).toBeInstanceOf(
      MockMarketDataProvider,
    );
  });

  it('el mock no necesita clave y usa el reloj inyectado', async () => {
    const provider = createMarketDataProvider(
      { MARKET_DATA_PROVIDER: 'mock' },
      { now: () => Date.parse('2026-11-30T15:28:30Z') },
    );
    const [quote] = await provider.getQuotes(['AAPL']);
    expect(quote?.updatedAt).toBe('2026-11-30T15:28:30.000Z');
  });

  it('twelvedata con clave devuelve el adaptador real', () => {
    const provider = createMarketDataProvider({
      MARKET_DATA_PROVIDER: 'twelvedata',
      TWELVE_DATA_API_KEY: TEST_API_KEY,
    });
    expect(provider).toBeInstanceOf(TwelveDataProvider);
    expect(provider.name).toBe('twelvedata');
  });

  it('twelvedata sin clave lanza un error claro que no incluye ningún valor', () => {
    const env = {
      MARKET_DATA_PROVIDER: 'twelvedata',
      TWELVE_DATA_API_KEY: '   ',
      TWELVE_DATA_CREDITS_PER_MINUTE: '77',
      DATABASE_URL: 'postgresql://usuario:contraseña_secreta@localhost/db',
    };
    let message = '';
    try {
      createMarketDataProvider(env);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('TWELVE_DATA_API_KEY');
    expect(message).toMatch(/twelvedata/i);
    // El nombre del proveedor aparece (es parte del mensaje); ningún otro valor del entorno.
    for (const [name, value] of Object.entries(env)) {
      if (name !== 'MARKET_DATA_PROVIDER' && value.trim() !== '') {
        expect(message).not.toContain(value);
      }
    }
    expect(message).not.toContain('contraseña');
  });

  it('twelvedata con la clave ausente (undefined) también falla', () => {
    expect(() => createMarketDataProvider({ MARKET_DATA_PROVIDER: 'twelvedata' })).toThrow(
      /TWELVE_DATA_API_KEY/,
    );
  });

  it('un proveedor desconocido falla sin repetir el valor', () => {
    const wrong = 'td_test_SECRET_pegada_por_error';
    let message = '';
    try {
      createMarketDataProvider({ MARKET_DATA_PROVIDER: wrong });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('MARKET_DATA_PROVIDER');
    expect(message).toContain('mock');
    expect(message).toContain('twelvedata');
    expect(message).not.toContain(wrong);
  });

  describe('límites de créditos', () => {
    const base = { MARKET_DATA_PROVIDER: 'twelvedata', TWELVE_DATA_API_KEY: TEST_API_KEY };

    /** Hace `calls` peticiones de 1 crédito y devuelve cuántas esperas hubo y cuántas llamadas. */
    async function run(env: Record<string, string>, calls: number) {
      const clock = createFakeClock('2026-11-30T15:00:30Z');
      const stub = createFetchStub(() => jsonResponse(fixture('ts_1day')));
      const provider = createMarketDataProvider(
        { ...base, ...env },
        { fetch: stub.fetch, now: clock.now, sleep: clock.sleep },
      );
      let failure: unknown;
      try {
        for (let i = 0; i < calls; i++) await provider.getCandles('AAPL', '1d');
      } catch (error) {
        failure = error;
      }
      return { sleeps: clock.sleeps, requests: stub.calls.length, failure };
    }

    it('por defecto son 8 por minuto y 800 por día', async () => {
      expect(DEFAULT_CREDITS_PER_MINUTE).toBe(8);
      expect(DEFAULT_CREDITS_PER_DAY).toBe(800);
      const { sleeps, requests } = await run({}, 9);
      expect(requests).toBe(9);
      expect(sleeps).toEqual([30_000]); // el 9.º crédito espera al minuto siguiente
    });

    it('TWELVE_DATA_CREDITS_PER_MINUTE cambia el límite por minuto', async () => {
      const { sleeps } = await run({ TWELVE_DATA_CREDITS_PER_MINUTE: '2' }, 3);
      expect(sleeps).toEqual([30_000]);
      const relaxed = await run({ TWELVE_DATA_CREDITS_PER_MINUTE: '30' }, 20);
      expect(relaxed.sleeps).toEqual([]);
    });

    it('TWELVE_DATA_CREDITS_PER_DAY cambia el tope diario', async () => {
      const { requests, failure } = await run(
        { TWELVE_DATA_CREDITS_PER_MINUTE: '50', TWELVE_DATA_CREDITS_PER_DAY: '3' },
        5,
      );
      expect(requests).toBe(3);
      expect(failure).toMatchObject({ code: 'budget_exhausted', retryable: false });
    });

    it('usa valores por defecto si las variables están vacías', async () => {
      const { sleeps } = await run(
        { TWELVE_DATA_CREDITS_PER_MINUTE: '', TWELVE_DATA_CREDITS_PER_DAY: ' ' },
        9,
      );
      expect(sleeps).toEqual([30_000]);
    });

    it.each(['0', '-3', '1.5', 'ocho', '8 créditos', 'NaN'])(
      'rechaza TWELVE_DATA_CREDITS_PER_MINUTE=%j sin repetir el valor',
      (value) => {
        let message = '';
        try {
          createMarketDataProvider({ ...base, TWELVE_DATA_CREDITS_PER_MINUTE: value });
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message).toContain('TWELVE_DATA_CREDITS_PER_MINUTE');
        expect(message).not.toContain(TEST_API_KEY);
      },
    );

    it('rechaza un TWELVE_DATA_CREDITS_PER_DAY inválido', () => {
      expect(() =>
        createMarketDataProvider({ ...base, TWELVE_DATA_CREDITS_PER_DAY: '-1' }),
      ).toThrow(/TWELVE_DATA_CREDITS_PER_DAY/);
    });

    it('con el límite por minuto por defecto los lotes de cotizaciones son de 8 símbolos', async () => {
      const stub = createFetchStub((call) =>
        jsonResponse(
          Object.fromEntries(
            (call.param('symbol') ?? '')
              .split(',')
              .map((s) => [s, { ...fixture('quote_single'), symbol: s }]),
          ),
        ),
      );
      const clock = createFakeClock('2026-11-30T15:00:00Z');
      const provider = createMarketDataProvider(base, {
        fetch: stub.fetch,
        now: clock.now,
        sleep: clock.sleep,
      });
      await provider.getQuotes([...DEFAULT_TRACKED_SYMBOLS]);
      expect(stub.calls.map((c) => c.param('symbol')?.split(',').length)).toEqual([8, 5]);
    });
  });
});

describe('DEFAULT_TRACKED_SYMBOLS', () => {
  it('es la lista pedida', () => {
    expect([...DEFAULT_TRACKED_SYMBOLS]).toEqual([
      'AAPL',
      'MSFT',
      'NVDA',
      'AMZN',
      'GOOGL',
      'META',
      'TSLA',
      'SPY',
      'QQQ',
      'DIA',
      'IWM',
      'EUR/USD',
      'BTC/USD',
    ]);
  });

  it('son símbolos válidos, sin repetir y caben en una petición', () => {
    expect(DEFAULT_TRACKED_SYMBOLS.every(isValidSymbol)).toBe(true);
    expect(new Set(DEFAULT_TRACKED_SYMBOLS).size).toBe(DEFAULT_TRACKED_SYMBOLS.length);
    expect(DEFAULT_TRACKED_SYMBOLS.length).toBeLessThanOrEqual(MAX_SYMBOLS_PER_REQUEST);
  });

  it('está congelada y todos sus símbolos existen en el mock', async () => {
    expect(Object.isFrozen(DEFAULT_TRACKED_SYMBOLS)).toBe(true);
    const mock = new MockMarketDataProvider({ now: () => Date.parse('2026-11-30T15:00:00Z') });
    const quotes = await mock.getQuotes([...DEFAULT_TRACKED_SYMBOLS]);
    expect(quotes.map((q) => q.symbol)).toEqual([...DEFAULT_TRACKED_SYMBOLS]);
  });
});

describe('parseTrackedSymbols', () => {
  it.each([undefined, '', '   ', ',', ' , ,, '])(
    'con %j devuelve los símbolos por defecto',
    (value) => {
      expect(parseTrackedSymbols(value)).toEqual([...DEFAULT_TRACKED_SYMBOLS]);
    },
  );

  it('devuelve una copia: modificarla no altera los valores por defecto', () => {
    const symbols = parseTrackedSymbols();
    symbols.push('XXXX');
    symbols.shift();
    expect(parseTrackedSymbols()).toEqual([...DEFAULT_TRACKED_SYMBOLS]);
    expect(DEFAULT_TRACKED_SYMBOLS).toHaveLength(13);
  });

  it('separa por comas y normaliza (mayúsculas y espacios)', () => {
    expect(parseTrackedSymbols('aapl, msft ,  eur/usd,btc / usd')).toEqual([
      'AAPL',
      'MSFT',
      'EUR/USD',
      'BTC/USD',
    ]);
  });

  it('deduplica conservando el primer orden', () => {
    expect(parseTrackedSymbols('MSFT,aapl,MSFT, AAPL ,spy')).toEqual(['MSFT', 'AAPL', 'SPY']);
  });

  it('ignora los elementos vacíos', () => {
    expect(parseTrackedSymbols(',AAPL,,MSFT,')).toEqual(['AAPL', 'MSFT']);
  });

  it('admite los ETF irlandeses con sufijo de bolsa (como en .env.example)', () => {
    expect(parseTrackedSymbols('aapl, cspx.l ,sxr8.de, EUR/USD')).toEqual([
      'AAPL',
      'CSPX.L',
      'SXR8.DE',
      'EUR/USD',
    ]);
  });

  it('admite símbolos con punto y guion', () => {
    expect(parseTrackedSymbols('brk.b, bf-b')).toEqual(['BRK.B', 'BF-B']);
  });

  it.each(['AAPL,$$$', 'AAPL,../etc', 'AAPL,A..B', 'AAPL,' + 'X'.repeat(21), 'ÑANDÚ', 'AAPL;MSFT'])(
    'rechaza una lista con un símbolo inválido: %j',
    (value) => {
      expect(() => parseTrackedSymbols(value)).toThrow(/Símbolo inválido/);
    },
  );
});

describe('createMarketDataProvider: live (Twelve Data + Alpha Vantage)', () => {
  const AV_KEY = 'av_test_OTHER_secret_77';
  const live = {
    MARKET_DATA_PROVIDER: 'live',
    TWELVE_DATA_API_KEY: TEST_API_KEY,
    ALPHA_VANTAGE_API_KEY: AV_KEY,
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Servidor simulado de ambos proveedores, distinguidos por el host. */
  function liveServers() {
    return createFetchStub((call) => {
      if (call.url.hostname === 'www.alphavantage.co') {
        return jsonResponse(fixture('daily_cspx', 'alphavantage'));
      }
      switch (call.url.pathname) {
        case '/quote':
          return jsonResponse(fixture('quote_single'));
        case '/stocks':
          return jsonResponse(fixture('stocks_aapl'));
        default:
          return jsonResponse({ data: [], status: 'ok' });
      }
    });
  }

  it('MARKET_DATA_PROVIDER_NAMES incluye live', () => {
    expect([...MARKET_DATA_PROVIDER_NAMES]).toEqual(['mock', 'twelvedata', 'live']);
  });

  it('con las dos claves devuelve el proveedor compuesto live', () => {
    const provider = createMarketDataProvider(live);
    expect(provider).toBeInstanceOf(RoutingMarketDataProvider);
    expect(provider.name).toBe('live');
  });

  it('es insensible a mayúsculas y espacios', () => {
    expect(createMarketDataProvider({ ...live, MARKET_DATA_PROVIDER: ' LIVE ' }).name).toBe('live');
  });

  it('reparte: los irlandeses van a Alpha Vantage (clave en la URL) y el resto a Twelve Data (clave en la cabecera)', async () => {
    const stub = liveServers();
    const clock = createFakeClock('2026-11-30T15:00:00Z');
    const provider = createMarketDataProvider(live, {
      fetch: stub.fetch,
      now: clock.now,
      sleep: clock.sleep,
    });

    const quotes = await provider.getQuotes(['CSPX.L', 'AAPL']);

    expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L', 'AAPL']);
    expect(quotes[0]).toMatchObject({ price: 786.42, previousClose: 781.29 });
    expect(quotes[1]).toMatchObject({ price: 356.12 });
    const byHost = (host: string) => stub.calls.filter((c) => c.url.hostname === host);
    expect(byHost('www.alphavantage.co')).toHaveLength(1);
    expect(byHost('www.alphavantage.co')[0]?.param('apikey')).toBe(AV_KEY);
    expect(byHost('api.twelvedata.com')).toHaveLength(1);
    expect(byHost('api.twelvedata.com')[0]?.headers.get('authorization')).toBe(
      `apikey ${TEST_API_KEY}`,
    );
  });

  it('el catálogo live incluye los ETF irlandeses', async () => {
    const stub = liveServers();
    const provider = createMarketDataProvider(live, { fetch: stub.fetch });
    const symbols = (await provider.listInstruments()).map((i) => i.symbol);
    expect(symbols).toContain('AAPL');
    expect(symbols).toContain('CSPX.L');
    expect(symbols).toContain('SXR8.DE');
    // El catálogo y la búsqueda irlandeses son locales: Alpha Vantage no recibe peticiones.
    expect(stub.calls.some((c) => c.url.hostname === 'www.alphavantage.co')).toBe(false);
  });

  describe('sin ALPHA_VANTAGE_API_KEY', () => {
    const noAv = { MARKET_DATA_PROVIDER: 'live', TWELVE_DATA_API_KEY: TEST_API_KEY };

    it('avisa con console.warn sin mostrar ningún valor y sigue funcionando', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const provider = createMarketDataProvider(noAv);
      expect(provider.name).toBe('live');
      expect(warn).toHaveBeenCalledTimes(1);
      const message = String(warn.mock.calls[0]?.[0]);
      expect(message).toContain('ALPHA_VANTAGE_API_KEY');
      expect(message).not.toContain(TEST_API_KEY);
    });

    it('el aviso se puede redirigir con deps.warn', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const messages: string[] = [];
      createMarketDataProvider(
        { ...noAv, ALPHA_VANTAGE_API_KEY: '  ' },
        { warn: (m) => messages.push(m) },
      );
      expect(messages).toHaveLength(1);
      expect(warn).not.toHaveBeenCalled();
    });

    it('no avisa si la clave existe', () => {
      const messages: string[] = [];
      createMarketDataProvider(live, { warn: (m) => messages.push(m) });
      expect(messages).toEqual([]);
    });

    it('los irlandeses no aparecen en el catálogo ni en la búsqueda y getQuotes los omite', async () => {
      const stub = liveServers();
      const provider = createMarketDataProvider(noAv, { fetch: stub.fetch, warn: () => undefined });

      expect((await provider.listInstruments()).map((i) => i.symbol)).toEqual(['AAPL']);
      expect(await provider.searchInstruments('cspx')).toEqual([]);
      const before = stub.calls.length;
      expect(await provider.getQuotes(['CSPX.L'])).toEqual([]);
      expect(stub.calls).toHaveLength(before); // ni siquiera se llama a Twelve Data
      expect((await provider.getQuotes(['AAPL', 'CSPX.L'])).map((q) => q.symbol)).toEqual(['AAPL']);
      expect(await failureOf(() => provider.getCandles('CSPX.L', '1d'))).toMatchObject({
        code: 'not_found',
      });
      expect(stub.calls.some((c) => c.url.hostname === 'www.alphavantage.co')).toBe(false);
    });
  });

  it('live sin TWELVE_DATA_API_KEY falla con un error claro que no incluye valores', () => {
    let message = '';
    try {
      createMarketDataProvider({ MARKET_DATA_PROVIDER: 'live', ALPHA_VANTAGE_API_KEY: AV_KEY });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('TWELVE_DATA_API_KEY');
    expect(message).toContain('live');
    expect(message).not.toContain(AV_KEY);
  });

  describe('límites de Alpha Vantage', () => {
    async function run(env: Record<string, string>, quotesOf: string[][]) {
      const stub = liveServers();
      const clock = createFakeClock('2026-11-30T15:00:00Z');
      const provider = createMarketDataProvider(
        { ...live, ...env },
        { fetch: stub.fetch, now: clock.now, sleep: clock.sleep },
      );
      let failure: unknown;
      try {
        for (const symbols of quotesOf) await provider.getQuotes(symbols);
      } catch (error) {
        failure = error;
      }
      const avCalls = stub.calls.filter((c) => c.url.hostname === 'www.alphavantage.co').length;
      return { sleeps: clock.sleeps, avCalls, failure };
    }

    it('por defecto: 1100 ms entre peticiones y 25 al día', async () => {
      const { sleeps, avCalls } = await run({}, [['CSPX.L', 'VUAA.L']]);
      expect(avCalls).toBe(2);
      expect(sleeps).toEqual([1100]);
    });

    it('ALPHA_VANTAGE_MIN_INTERVAL_MS cambia la pausa', async () => {
      const { sleeps } = await run({ ALPHA_VANTAGE_MIN_INTERVAL_MS: '3000' }, [
        ['CSPX.L', 'VUAA.L'],
      ]);
      expect(sleeps).toEqual([3000]);
    });

    it('ALPHA_VANTAGE_REQUESTS_PER_DAY cambia el tope diario', async () => {
      const { avCalls, failure } = await run({ ALPHA_VANTAGE_REQUESTS_PER_DAY: '2' }, [
        ['CSPX.L', 'VUAA.L'],
        ['IWDA.L'],
      ]);
      expect(avCalls).toBe(2);
      expect(failure).toMatchObject({ code: 'budget_exhausted', retryable: false });
    });

    it('usa los valores por defecto si las variables están vacías', async () => {
      const { sleeps } = await run(
        { ALPHA_VANTAGE_MIN_INTERVAL_MS: '', ALPHA_VANTAGE_REQUESTS_PER_DAY: ' ' },
        [['CSPX.L', 'VUAA.L']],
      );
      expect(sleeps).toEqual([1100]);
    });

    it.each([
      ['ALPHA_VANTAGE_REQUESTS_PER_DAY', '0'],
      ['ALPHA_VANTAGE_REQUESTS_PER_DAY', '-5'],
      ['ALPHA_VANTAGE_REQUESTS_PER_DAY', 'veinticinco'],
      ['ALPHA_VANTAGE_MIN_INTERVAL_MS', '1.5'],
      ['ALPHA_VANTAGE_MIN_INTERVAL_MS', 'rápido'],
    ])(
      'rechaza %s=%j nombrando la variable y sin repetir el valor ni las claves',
      (name, value) => {
        let message = '';
        try {
          createMarketDataProvider({ ...live, [name]: value });
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message).toContain(name);
        expect(message).not.toContain(AV_KEY);
        expect(message).not.toContain(TEST_API_KEY);
        expect(message).not.toContain(value);
      },
    );
  });

  it('si Alpha Vantage agota su cupo diario a mitad de la lista, llegan las de EE.UU. y las que ya tenía (deps.onProviderError)', async () => {
    const stub = liveServers();
    const clock = createFakeClock('2026-11-30T15:00:00Z');
    const errors: Array<{ error: unknown; provider: string; symbols: string[] }> = [];
    const provider = createMarketDataProvider(
      { ...live, ALPHA_VANTAGE_REQUESTS_PER_DAY: '1' },
      {
        fetch: stub.fetch,
        now: clock.now,
        sleep: clock.sleep,
        onProviderError: (error, context) => errors.push({ error, ...context }),
      },
    );

    const quotes = await provider.getQuotes(['AAPL', 'CSPX.L', 'VUAA.L']);

    // CSPX.L llegó antes de agotarse el cupo: ya no se pierde.
    expect(quotes.map((q) => q.symbol)).toEqual(['AAPL', 'CSPX.L']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ provider: 'alphavantage', symbols: ['VUAA.L'] });
    expect(errors[0]?.error).toMatchObject({ code: 'budget_exhausted' });
  });

  it('si Alpha Vantage no puede dar ninguna, el enrutador devuelve las de EE.UU. y avisa de las irlandesas', async () => {
    const clock = createFakeClock('2026-11-30T15:00:00Z');
    const stub = createFetchStub((call) =>
      call.url.hostname === 'www.alphavantage.co'
        ? jsonResponse({ Information: 'Our standard API rate limit is 25 requests per day.' })
        : jsonResponse(fixture('quote_single')),
    );
    const errors: Array<{ error: unknown; provider: string; symbols: string[] }> = [];
    const provider = createMarketDataProvider(live, {
      fetch: stub.fetch,
      now: clock.now,
      sleep: clock.sleep,
      onProviderError: (error, context) => errors.push({ error, ...context }),
    });

    const quotes = await provider.getQuotes(['AAPL', 'CSPX.L', 'VUAA.L']);

    expect(quotes.map((q) => q.symbol)).toEqual(['AAPL']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ provider: 'alphavantage', symbols: ['CSPX.L', 'VUAA.L'] });
    expect(errors[0]?.error).toMatchObject({ code: 'budget_exhausted' });
  });

  it('un "Invalid API call" intermitente de un ETF no deja sin precio a los demás (deps.onProviderError)', async () => {
    const clock = createFakeClock('2026-11-30T15:00:00Z');
    const stub = createFetchStub((call) => {
      if (call.url.hostname !== 'www.alphavantage.co') return jsonResponse(fixture('quote_single'));
      return call.param('symbol') === 'VUSA.LON'
        ? jsonResponse({
            'Error Message': 'Invalid API call. Please retry or visit the documentation.',
          })
        : jsonResponse(fixture('daily_cspx', 'alphavantage'));
    });
    const errors: Array<{ error: unknown; provider: string; symbols: string[] }> = [];
    const provider = createMarketDataProvider(live, {
      fetch: stub.fetch,
      now: clock.now,
      sleep: clock.sleep,
      onProviderError: (error, context) => errors.push({ error, ...context }),
    });

    const quotes = await provider.getQuotes(['AAPL', 'CSPX.L', 'VUSA.L', 'VUAA.L']);

    expect(quotes.map((q) => q.symbol)).toEqual(['AAPL', 'CSPX.L', 'VUAA.L']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ provider: 'alphavantage', symbols: ['VUSA.L'] });
    expect(errors[0]?.error).toMatchObject({ code: 'provider', retryable: true });
  });

  it('con twelvedata, un lote que falla avisa con deps.onProviderError y los demás se devuelven', async () => {
    const clock = createFakeClock('2026-11-30T15:00:20Z');
    const symbols = Array.from({ length: 10 }, (_, i) => `T${i}`);
    const stub = createFetchStub((call) => {
      const requested = (call.param('symbol') ?? '').split(',');
      return requested[0] === 'T8'
        ? jsonResponse({ code: 500, message: 'boom', status: 'error' }, { status: 500 })
        : jsonResponse(
            Object.fromEntries(
              requested.map((s) => [s, { ...fixture('quote_single'), symbol: s }]),
            ),
          );
    });
    const errors: Array<{ error: unknown; provider: string; symbols: string[] }> = [];
    const provider = createMarketDataProvider(
      { MARKET_DATA_PROVIDER: 'twelvedata', TWELVE_DATA_API_KEY: TEST_API_KEY },
      {
        fetch: stub.fetch,
        now: clock.now,
        sleep: clock.sleep,
        onProviderError: (error, context) => errors.push({ error, ...context }),
      },
    );

    const quotes = await provider.getQuotes(symbols);

    expect(quotes.map((q) => q.symbol)).toEqual(symbols.slice(0, 8));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ provider: 'twelvedata', symbols: ['T8', 'T9'] });
  });

  it('sin deps.onProviderError, el fallo parcial avisa con console.warn sin mostrar claves', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const stub = liveServers();
    const clock = createFakeClock('2026-11-30T15:00:00Z');
    const provider = createMarketDataProvider(
      { ...live, ALPHA_VANTAGE_REQUESTS_PER_DAY: '1' },
      { fetch: stub.fetch, now: clock.now, sleep: clock.sleep },
    );
    await provider.getQuotes(['AAPL', 'CSPX.L', 'VUAA.L']);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain('alphavantage');
    expect(message).not.toContain(AV_KEY);
    expect(message).not.toContain(TEST_API_KEY);
  });

  it('el modo mock incluye los ETF irlandeses (con el mismo comportamiento que el real)', async () => {
    const mock = createMarketDataProvider({}, { now: () => Date.parse('2026-11-30T22:00:00Z') });
    expect((await mock.listInstruments()).map((i) => i.symbol)).toContain('CSPX.L');
    expect((await mock.getQuotes(['CSPX.L']))[0]?.symbol).toBe('CSPX.L');
    await expect(mock.getCandles('CSPX.L', '1h')).rejects.toMatchObject({ code: 'plan' });
  });

  it('el modo twelvedata sigue siendo solo Twelve Data', () => {
    expect(
      createMarketDataProvider({
        MARKET_DATA_PROVIDER: 'twelvedata',
        TWELVE_DATA_API_KEY: TEST_API_KEY,
      }),
    ).toBeInstanceOf(TwelveDataProvider);
  });
});
