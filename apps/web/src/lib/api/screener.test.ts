import { defaultScreenerQuery, parseScreenerParams } from '@invertir/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSavedScreen,
  deleteSavedScreen,
  getSavedScreens,
  getScreener,
  updateSavedScreen,
} from './index';

const fetchMock = vi.fn<typeof fetch>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
  return { url: new URL(String(url)), init: init as RequestInit };
};

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test');
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('getScreener', () => {
  it('sin filtros pide /screener a secas, sin caché', async () => {
    fetchMock.mockResolvedValue(json({ rows: [] }));

    await getScreener(defaultScreenerQuery());

    const { url, init } = lastCall();
    expect(url.pathname).toBe('/api/v1/screener');
    expect(url.search).toBe('');
    expect(init.cache).toBe('no-store');
  });

  it('escribe la consulta con el serializador de shared: la misma cadena que la URL de la web', async () => {
    fetchMock.mockResolvedValue(json({ rows: [] }));
    const { query } = parseScreenerParams(
      new URLSearchParams(
        'bolsa=NYSE&bolsa=NASDAQ&industria=Hotels%2C%20Restaurants%20%26%20Leisure&cap_min=10000&rsi_max=30&orden=rsi&dir=asc',
      ),
    );

    await getScreener(query);

    expect(lastCall().url.search).toBe(
      '?bolsa=NASDAQ&bolsa=NYSE&industria=Hotels%2C%20Restaurants%20%26%20Leisure&cap_min=10000&rsi_max=30&orden=rsi&dir=asc',
    );
    // Las industrias con comas llegan enteras, no partidas.
    expect(lastCall().url.searchParams.getAll('industria')).toEqual([
      'Hotels, Restaurants & Leisure',
    ]);
  });

  it('no envía la vista: es cosa de la web y la API la ignora', async () => {
    fetchMock.mockResolvedValue(json({ rows: [] }));
    const { query } = parseScreenerParams(new URLSearchParams('pe_max=20&vista=tecnico'));

    await getScreener(query);

    expect(lastCall().url.search).toBe('?pe_max=20');
  });
});

describe('filtros guardados', () => {
  it('getSavedScreens pide /screener/saved sin caché', async () => {
    fetchMock.mockResolvedValue(json([]));

    await expect(getSavedScreens()).resolves.toEqual([]);
    expect(lastCall().url.pathname).toBe('/api/v1/screener/saved');
    expect(lastCall().init.cache).toBe('no-store');
  });

  it('createSavedScreen hace POST con el nombre y los parámetros', async () => {
    fetchMock.mockResolvedValue(json({ id: 3, name: 'Grandes', params: 'cap_min=200000' }, 201));

    await createSavedScreen({ name: 'Grandes', params: 'cap_min=200000' });

    const { url, init } = lastCall();
    expect(url.pathname).toBe('/api/v1/screener/saved');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Grandes', params: 'cap_min=200000' });
  });

  it('updateSavedScreen hace PATCH solo con lo que cambia', async () => {
    fetchMock.mockResolvedValue(json({ id: 3, name: 'Otro', params: '' }));

    await updateSavedScreen(3, { name: 'Otro' });

    const { url, init } = lastCall();
    expect(url.pathname).toBe('/api/v1/screener/saved/3');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Otro' });
  });

  it('deleteSavedScreen hace DELETE y acepta el 204', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(deleteSavedScreen(3)).resolves.toBeUndefined();
    expect(lastCall().url.pathname).toBe('/api/v1/screener/saved/3');
    expect(lastCall().init.method).toBe('DELETE');
  });
});
