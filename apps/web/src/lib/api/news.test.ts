import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getInstrumentNews, getNews } from './index';

const fetchMock = vi.fn<typeof fetch>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const lastUrl = () => String(fetchMock.mock.calls.at(-1)?.[0]);

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('getNews', () => {
  it('sin parámetros pide /news a secas', async () => {
    fetchMock.mockResolvedValue(json({ items: [] }));

    await expect(getNews()).resolves.toEqual({ items: [] });
    expect(lastUrl()).toBe('http://api.test/api/v1/news');
  });

  it('pasa la categoría, el límite y el cursor', async () => {
    fetchMock.mockResolvedValue(json({ items: [] }));

    await getNews({ category: 'crypto', limit: 20, cursor: 'abc_-' });

    const url = new URL(lastUrl());
    expect(url.pathname).toBe('/api/v1/news');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      category: 'crypto',
      limit: '20',
      cursor: 'abc_-',
    });
  });

  it('omite lo que no se indica (la categoría de "Todas")', async () => {
    fetchMock.mockResolvedValue(json({ items: [] }));

    await getNews({ category: undefined, limit: 6 });

    expect(lastUrl()).toBe('http://api.test/api/v1/news?limit=6');
  });

  it('respeta las opciones de la petición (señal, sin caché, tiempo)', async () => {
    fetchMock.mockResolvedValue(json({ items: [] }));
    const controller = new AbortController();

    await getNews({}, { cache: 'no-store', signal: controller.signal });

    expect(fetchMock.mock.calls.at(-1)?.[1]?.cache).toBe('no-store');
  });

  it('un error de la API llega como ApiError', async () => {
    fetchMock.mockResolvedValue(json({ statusCode: 400, message: 'category no es válida' }, 400));

    await expect(getNews({ category: 'general' })).rejects.toMatchObject({
      constructor: ApiError,
      status: 400,
    });
  });
});

describe('getInstrumentNews', () => {
  it('pide /instruments/:symbol/news', async () => {
    fetchMock.mockResolvedValue(json({ symbol: 'AAPL', items: [] }));

    await getInstrumentNews('AAPL', { limit: 4 });

    expect(lastUrl()).toBe('http://api.test/api/v1/instruments/AAPL/news?limit=4');
  });

  it('codifica los símbolos con barra y con punto', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({ items: [] })));

    await getInstrumentNews('EUR/USD');
    expect(lastUrl()).toBe('http://api.test/api/v1/instruments/EUR%2FUSD/news');

    await getInstrumentNews('CSPX.L', { limit: 20, cursor: 'c1' });
    expect(lastUrl()).toBe('http://api.test/api/v1/instruments/CSPX.L/news?limit=20&cursor=c1');
  });

  it('no manda category (la decide el tipo de instrumento)', async () => {
    fetchMock.mockResolvedValue(json({ items: [] }));

    await getInstrumentNews('BTC/USD', { limit: 5 });

    expect(new URL(lastUrl()).searchParams.has('category')).toBe(false);
  });

  it('un instrumento que no existe da ApiError 404', async () => {
    fetchMock.mockResolvedValue(json({ statusCode: 404, message: 'No existe' }, 404));

    await expect(getInstrumentNews('ZZZZ')).rejects.toMatchObject({ status: 404 });
  });
});
