import type {
  CandlesResponse,
  InstrumentDetail,
  MarketOverview,
  TechnicalAnalysis,
  TechnicalSummaryResponse,
} from '@invertir/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  fetchJson,
  addFavorite,
  getCandles,
  getEarnings,
  getFavorites,
  getFinancials,
  getFundamentals,
  getInstrument,
  getMarketOverview,
  getQuote,
  getRatiosHistory,
  getRecommendations,
  getTechnical,
  getTechnicalSummary,
  isAbortError,
  isApiError,
  removeFavorite,
  reorderFavorites,
  searchInstruments,
} from './index';

const fetchMock = vi.fn<typeof fetch>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Última petición hecha: su URL y sus opciones. */
function lastRequest(): { url: string; init: RequestInit } {
  const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
  return { url: String(url), init: init ?? {} };
}

/** `fetch` que no responde nunca y rechaza cuando se aborta su señal, como el de verdad. */
function hangingFetch(): void {
  fetchMock.mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }),
  );
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('fetchJson', () => {
  it('pide a la base de NEXT_PUBLIC_API_URL con el prefijo /api/v1 y devuelve el JSON', async () => {
    fetchMock.mockResolvedValue(json({ ok: true }));

    await expect(fetchJson('/instruments/AAPL')).resolves.toEqual({ ok: true });

    const { url, init } = lastRequest();
    expect(url).toBe('http://api.test/api/v1/instruments/AAPL');
    expect(new Headers(init.headers).get('accept')).toBe('application/json');
  });

  it('quita la barra final de la base', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test///');
    fetchMock.mockResolvedValue(json({}));

    await fetchJson('/markets/overview');

    expect(lastRequest().url).toBe('http://api.test/api/v1/markets/overview');
  });

  it('añade la query sin los valores undefined ni null', async () => {
    fetchMock.mockResolvedValue(json({}));

    await fetchJson('/x', { query: { a: 1, b: 'dos palabras', c: undefined, d: null } });

    expect(lastRequest().url).toBe('http://api.test/api/v1/x?a=1&b=dos+palabras');
  });

  it('pasa cache y next a fetch (para los componentes de servidor)', async () => {
    fetchMock.mockResolvedValue(json({}));

    await fetchJson('/x', { cache: 'no-store', next: { revalidate: 30 } });

    expect(lastRequest().init).toMatchObject({ cache: 'no-store', next: { revalidate: 30 } });
  });

  it('lanza ApiError con el estado y el cuerpo cuando la API responde con un error', async () => {
    const body = { statusCode: 404, message: 'Instrumento no encontrado', error: 'Not Found' };
    fetchMock.mockResolvedValue(json(body, 404));

    const error = await fetchJson('/instruments/NOPE').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, body, kind: 'http', isNotFound: true });
    expect((error as ApiError).message).toBe('Instrumento no encontrado');
    expect(isApiError(error, 404)).toBe(true);
    expect(isApiError(error, 500)).toBe(false);
  });

  it('une los mensajes de validación en una sola frase', async () => {
    const body = { statusCode: 400, message: ['q es obligatorio', 'limit inválido'] };
    fetchMock.mockResolvedValue(json(body, 400));

    const error = await fetchJson('/x').catch((e: unknown) => e);

    expect((error as ApiError).message).toBe('q es obligatorio. limit inválido');
  });

  it('lanza ApiError sin cuerpo si el error no es JSON (por ejemplo, un proxy)', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 }));

    const error = await fetchJson('/x').catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 502, body: null, kind: 'http' });
    expect((error as ApiError).message).toBe('La API respondió con el estado 502');
  });

  it('lanza ApiError de tipo network ante un error de red', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    const error = await fetchJson('/x').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, kind: 'network' });
    expect((error as ApiError).cause).toBeInstanceOf(TypeError);
  });

  it('lanza ApiError de tipo timeout cuando se agota el tiempo de espera', async () => {
    hangingFetch();

    const error = await fetchJson('/x', { timeoutMs: 20 }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, kind: 'timeout' });
  });

  it('lanza ApiError de tipo invalid-response si un éxito no trae JSON', async () => {
    fetchMock.mockResolvedValue(new Response('no soy json', { status: 200 }));

    const error = await fetchJson('/x').catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 200, kind: 'invalid-response' });
  });

  it('deja pasar el AbortError cuando quien llama cancela con su propia señal', async () => {
    hangingFetch();
    const controller = new AbortController();

    const request = fetchJson('/x', { signal: controller.signal }).catch((e: unknown) => e);
    controller.abort();
    const error = await request;

    expect(error).not.toBeInstanceOf(ApiError);
    expect(isAbortError(error)).toBe(true);
  });

  it('lanza ApiError de tipo network si no hay NEXT_PUBLIC_API_URL', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');

    const error = await fetchJson('/x').catch((e: unknown) => e);

    expect(error).toMatchObject({ status: 0, kind: 'network' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('funciones de la API', () => {
  it('searchInstruments pide /instruments/search con q y limit', async () => {
    fetchMock.mockResolvedValue(json({ results: [] }));
    const controller = new AbortController();

    await expect(
      searchInstruments('apple inc', { limit: 8, signal: controller.signal }),
    ).resolves.toEqual({
      results: [],
    });

    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/search?q=apple+inc&limit=8');
  });

  it('searchInstruments sin limit no lo envía', async () => {
    fetchMock.mockResolvedValue(json({ results: [] }));

    await searchInstruments('aapl');

    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/search?q=aapl');
  });

  it('getInstrument codifica el símbolo: EUR/USD va como EUR%2FUSD', async () => {
    const detail = { symbol: 'EUR/USD' } as InstrumentDetail;
    fetchMock.mockResolvedValue(json(detail));

    await expect(getInstrument('EUR/USD')).resolves.toEqual(detail);

    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/EUR%2FUSD');
  });

  it('getInstrument deja intactos los puntos y guiones (BRK.B, BF-B)', async () => {
    // Una respuesta nueva por llamada: el cuerpo de una `Response` solo se puede leer una vez.
    fetchMock.mockImplementation(() => Promise.resolve(json({})));

    await getInstrument('BRK.B');
    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/BRK.B');

    await getInstrument('BF-B');
    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/BF-B');
  });

  it('getQuote pide /quote y propaga el 404 como ApiError', async () => {
    fetchMock.mockResolvedValue(
      json({ statusCode: 404, message: 'Sin cotización', error: 'Not Found' }, 404),
    );

    const error = await getQuote('BTC/USD', { cache: 'no-store' }).catch((e: unknown) => e);

    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/BTC%2FUSD/quote');
    expect(lastRequest().init.cache).toBe('no-store');
    expect(isApiError(error, 404)).toBe(true);
  });

  it('getCandles pide /candles con interval, from, to y limit', async () => {
    const response: CandlesResponse = { symbol: 'AAPL', interval: '1h', candles: [] };
    fetchMock.mockResolvedValue(json(response));

    await expect(
      getCandles('AAPL', {
        interval: '1h',
        from: '2026-03-02',
        to: '2026-03-03T21:00:00Z',
        limit: 300,
      }),
    ).resolves.toEqual(response);

    expect(lastRequest().url).toBe(
      'http://api.test/api/v1/instruments/AAPL/candles?interval=1h&from=2026-03-02&to=2026-03-03T21%3A00%3A00Z&limit=300',
    );
  });

  it('getCandles solo envía lo que se indica y distingue 1m de 1M', async () => {
    fetchMock.mockResolvedValue(json({}));

    await getCandles('EUR/USD', { interval: '1M' });

    expect(lastRequest().url).toBe(
      'http://api.test/api/v1/instruments/EUR%2FUSD/candles?interval=1M',
    );
  });

  it('getTechnical pide /technical con el interval y codifica el símbolo', async () => {
    const analysis = { symbol: 'EUR/USD', interval: '1h', available: false } as TechnicalAnalysis;
    fetchMock.mockResolvedValue(json(analysis));

    await expect(getTechnical('EUR/USD', '1h', { cache: 'no-store' })).resolves.toEqual(analysis);

    expect(lastRequest().url).toBe(
      'http://api.test/api/v1/instruments/EUR%2FUSD/technical?interval=1h',
    );
    expect(lastRequest().init.cache).toBe('no-store');
  });

  it('getTechnical distingue 1m de 1M y sin interval no lo envía (la API usa 1d)', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({})));

    await getTechnical('AAPL', '1M');
    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/AAPL/technical?interval=1M');

    await getTechnical('AAPL');
    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/AAPL/technical');
  });

  it('getTechnical propaga el 400 (intradía sin datos intradía) como ApiError', async () => {
    fetchMock.mockResolvedValue(
      json({ statusCode: 400, message: 'Solo hay velas diarias para este instrumento' }, 400),
    );

    const error = await getTechnical('CSPX.L', '1h').catch((e: unknown) => e);

    expect(isApiError(error, 400)).toBe(true);
    expect((error as ApiError).message).toBe('Solo hay velas diarias para este instrumento');
  });

  it('getTechnicalSummary pide /technical/summary', async () => {
    const summary = { symbol: 'BRK.B', items: [] } as TechnicalSummaryResponse;
    fetchMock.mockResolvedValue(json(summary));

    await expect(getTechnicalSummary('BRK.B', { cache: 'no-store' })).resolves.toEqual(summary);

    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/BRK.B/technical/summary');
    expect(lastRequest().init.cache).toBe('no-store');
  });

  it('getMarketOverview pide /markets/overview', async () => {
    const overview = { sections: [], generatedAt: 'x' } as unknown as MarketOverview;
    fetchMock.mockResolvedValue(json(overview));

    await expect(getMarketOverview({ cache: 'no-store' })).resolves.toEqual(overview);

    expect(lastRequest().url).toBe('http://api.test/api/v1/markets/overview');
    expect(lastRequest().init.cache).toBe('no-store');
  });
});

describe('favoritos', () => {
  const response = { items: [], max: 30, quoteIntervalSeconds: 120 };

  it('getFavorites pide /favorites', async () => {
    fetchMock.mockResolvedValue(json(response));

    await expect(getFavorites({ cache: 'no-store' })).resolves.toEqual(response);

    expect(lastRequest().url).toBe('http://api.test/api/v1/favorites');
    expect(lastRequest().init.cache).toBe('no-store');
    expect(lastRequest().init.method).toBeUndefined();
  });

  it('addFavorite hace PUT /favorites/:symbol con el símbolo codificado y devuelve el favorito', async () => {
    const item = { instrument: { symbol: 'BRK.B' }, position: 0 };
    fetchMock.mockResolvedValue(json(item, 201));

    await expect(addFavorite('BRK.B')).resolves.toEqual(item);

    expect(lastRequest().url).toBe('http://api.test/api/v1/favorites/BRK.B');
    expect(lastRequest().init.method).toBe('PUT');
    expect(lastRequest().init.body).toBeUndefined();
  });

  it('addFavorite acepta un 200 (ya estaba) igual que un 201', async () => {
    fetchMock.mockResolvedValue(json({ instrument: { symbol: 'AAPL' } }, 200));

    await expect(addFavorite('AAPL')).resolves.toEqual({ instrument: { symbol: 'AAPL' } });
  });

  it('addFavorite codifica los símbolos con barra', async () => {
    fetchMock.mockResolvedValue(json({}));

    await addFavorite('EUR/USD');

    expect(lastRequest().url).toBe('http://api.test/api/v1/favorites/EUR%2FUSD');
  });

  it.each([
    [400, 'EUR/USD no se puede marcar como favorito'],
    [404, 'Instrumento no encontrado'],
    [409, 'Has alcanzado el máximo de 30 favoritos'],
  ])('addFavorite propaga el %s con el mensaje de la API', async (status, message) => {
    fetchMock.mockResolvedValue(json({ statusCode: status, message }, status));

    const error = await addFavorite('AAPL').catch((e: unknown) => e);

    expect(isApiError(error, status)).toBe(true);
    expect((error as ApiError).message).toBe(message);
  });

  it('removeFavorite hace DELETE y con un 204 (sin cuerpo) devuelve undefined', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(removeFavorite('AAPL')).resolves.toBeUndefined();

    expect(lastRequest().url).toBe('http://api.test/api/v1/favorites/AAPL');
    expect(lastRequest().init.method).toBe('DELETE');
  });

  it('removeFavorite propaga un error de la API', async () => {
    fetchMock.mockResolvedValue(json({ statusCode: 404, message: 'No es favorito' }, 404));

    const error = await removeFavorite('AAPL').catch((e: unknown) => e);

    expect(isApiError(error, 404)).toBe(true);
  });

  it('reorderFavorites hace PUT /favorites/order con { symbols } como JSON', async () => {
    fetchMock.mockResolvedValue(json(response));

    await expect(reorderFavorites(['MSFT', 'AAPL'])).resolves.toEqual(response);

    expect(lastRequest().url).toBe('http://api.test/api/v1/favorites/order');
    expect(lastRequest().init.method).toBe('PUT');
    expect(lastRequest().init.body).toBe(JSON.stringify({ symbols: ['MSFT', 'AAPL'] }));
    expect(new Headers(lastRequest().init.headers).get('content-type')).toBe('application/json');
  });

  it('reorderFavorites propaga el 400 si no es una permutación', async () => {
    fetchMock.mockResolvedValue(
      json({ statusCode: 400, message: 'La lista debe tener todos los favoritos' }, 400),
    );

    const error = await reorderFavorites(['AAPL']).catch((e: unknown) => e);

    expect(isApiError(error, 400)).toBe(true);
    expect((error as ApiError).message).toBe('La lista debe tener todos los favoritos');
  });

  it('un 204 sin cuerpo no se confunde con una respuesta inválida', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(fetchJson('/favorites/AAPL', { method: 'DELETE' })).resolves.toBeUndefined();
  });
});

describe('fundamentales', () => {
  it('getFundamentals pide /fundamentals y codifica el símbolo', async () => {
    const overview = { symbol: 'BRK.B', status: 'pending', profile: null, ratios: null };
    fetchMock.mockResolvedValue(json(overview));

    await expect(getFundamentals('BRK.B', { cache: 'no-store' })).resolves.toEqual(overview);

    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/BRK.B/fundamentals');
    expect(lastRequest().init.cache).toBe('no-store');
  });

  it('getFundamentals propaga el 400 de lo que no es una acción', async () => {
    fetchMock.mockResolvedValue(
      json({ statusCode: 400, message: 'Solo las acciones tienen datos fundamentales' }, 400),
    );

    const error = await getFundamentals('SPY').catch((e: unknown) => e);

    expect(isApiError(error, 400)).toBe(true);
    expect((error as ApiError).message).toBe('Solo las acciones tienen datos fundamentales');
  });

  it('getFinancials pide /financials con period y limit', async () => {
    fetchMock.mockResolvedValue(json({ symbol: 'AMD', rows: [] }));

    await getFinancials('AMD', { period: 'quarter', limit: 24 });

    expect(lastRequest().url).toBe(
      'http://api.test/api/v1/instruments/AMD/financials?period=quarter&limit=24',
    );
  });

  it('getFinancials sin parámetros no envía query (la API usa anual y 10 periodos)', async () => {
    fetchMock.mockResolvedValue(json({ symbol: 'AMD', rows: [] }));

    await getFinancials('AMD');

    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/AMD/financials');
  });

  it('getRatiosHistory pide /ratios/history?period=', async () => {
    fetchMock.mockResolvedValue(json({ symbol: 'AMD', points: [] }));

    await getRatiosHistory('AMD', 'annual', { cache: 'no-store' });

    expect(lastRequest().url).toBe(
      'http://api.test/api/v1/instruments/AMD/ratios/history?period=annual',
    );
    expect(lastRequest().init.cache).toBe('no-store');
  });

  it('getEarnings y getRecommendations piden sus rutas', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({})));

    await getEarnings('KO');
    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/KO/earnings');

    await getRecommendations('KO');
    expect(lastRequest().url).toBe('http://api.test/api/v1/instruments/KO/recommendations');
  });
});
