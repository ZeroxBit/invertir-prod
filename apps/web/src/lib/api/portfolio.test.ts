import type { TransactionInput } from '@invertir/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createTransaction,
  deleteTransaction,
  getPortfolio,
  getPortfolioHistory,
  getPortfolioTransactions,
  updateTransaction,
} from './index';

const fetchMock = vi.fn<typeof fetch>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function lastRequest(): { url: string; init: RequestInit } {
  const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
  return { url: String(url), init: init ?? {} };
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

const BUY: TransactionInput = {
  symbol: 'AAPL',
  type: 'buy',
  date: '2026-12-01',
  quantity: '10.5',
  price: '150.25',
};

describe('lectura del portafolio', () => {
  it('getPortfolio pide /portfolio con la divisa y sin caché', async () => {
    fetchMock.mockResolvedValue(json({ currency: 'MXN' }));

    await expect(getPortfolio('MXN')).resolves.toEqual({ currency: 'MXN' });

    const { url, init } = lastRequest();
    expect(url).toBe('http://api.test/api/v1/portfolio?currency=MXN');
    expect(init.cache).toBe('no-store');
    expect(init.method).toBeUndefined();
  });

  it('getPortfolioHistory pide divisa y rango', async () => {
    fetchMock.mockResolvedValue(json({ points: [] }));

    await getPortfolioHistory('USD', '1Y');

    expect(lastRequest().url).toBe(
      'http://api.test/api/v1/portfolio/history?currency=USD&range=1Y',
    );
  });

  it('getPortfolioTransactions solo manda los filtros que hay', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({ items: [], nextCursor: null })));

    await getPortfolioTransactions({});
    expect(lastRequest().url).toBe('http://api.test/api/v1/portfolio/transactions');

    await getPortfolioTransactions({
      symbol: 'AAPL',
      type: 'sell',
      from: '2026-01-01',
      to: '2026-12-01',
      cursor: 'abc',
      limit: 50,
    });
    const url = new URL(lastRequest().url);
    expect(url.pathname).toBe('/api/v1/portfolio/transactions');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      symbol: 'AAPL',
      type: 'sell',
      from: '2026-01-01',
      to: '2026-12-01',
      cursor: 'abc',
      limit: '50',
    });
  });

  it('pasa la señal para poder cancelar', async () => {
    fetchMock.mockResolvedValue(json({}));
    const controller = new AbortController();

    await getPortfolio('USD', { signal: controller.signal });

    expect(lastRequest().init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('escritura de operaciones', () => {
  it('createTransaction hace POST con el cuerpo en JSON y los importes como texto', async () => {
    fetchMock.mockResolvedValue(json({ id: 7 }, 201));

    await expect(createTransaction(BUY)).resolves.toEqual({ id: 7 });

    const { url, init } = lastRequest();
    expect(url).toBe('http://api.test/api/v1/portfolio/transactions');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    // El texto exacto viaja tal cual: nunca "10.5" convertido a número.
    expect(init.body).toContain('"quantity":"10.5"');
    expect(init.body).toContain('"price":"150.25"');
    expect(JSON.parse(String(init.body))).toEqual(BUY);
  });

  it('updateTransaction hace PUT a /transactions/:id', async () => {
    fetchMock.mockResolvedValue(json({ id: 7 }));

    await updateTransaction(7, BUY);

    const { url, init } = lastRequest();
    expect(url).toBe('http://api.test/api/v1/portfolio/transactions/7');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual(BUY);
  });

  it('deleteTransaction hace DELETE y entiende el 204 sin cuerpo', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(deleteTransaction(7)).resolves.toBeUndefined();

    const { url, init } = lastRequest();
    expect(url).toBe('http://api.test/api/v1/portfolio/transactions/7');
    expect(init.method).toBe('DELETE');
    expect(init.body).toBeUndefined();
  });

  it('un 409 llega como ApiError con el mensaje en español y los detalles', async () => {
    const body = {
      statusCode: 409,
      error: 'Conflict',
      code: 'insufficient_quantity',
      message: 'No tienes 20 acciones de AAPL el 2026-12-01: solo hay 10.',
      details: { symbol: 'AAPL', date: '2026-12-01', available: '10', requested: '20' },
    };
    fetchMock.mockResolvedValue(json(body, 409));

    const error = await createTransaction({ ...BUY, type: 'sell' }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).message).toBe(body.message);
    expect((error as ApiError).body).toMatchObject({ code: 'insufficient_quantity' });
  });
});
