import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getEarningsCalendar } from './index';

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

describe('getEarningsCalendar', () => {
  it('sin parámetros pide /calendar/earnings a secas (la semana actual)', async () => {
    fetchMock.mockResolvedValue(json({ items: [] }));

    await expect(getEarningsCalendar()).resolves.toEqual({ items: [] });
    expect(lastUrl()).toBe('http://api.test/api/v1/calendar/earnings');
  });

  it('pasa el rango y el símbolo tal cual, sin pasar por ninguna zona horaria', async () => {
    fetchMock.mockResolvedValue(json({ items: [] }));

    await getEarningsCalendar({ from: '2026-12-07', to: '2026-12-13', symbol: 'AAPL' });

    const url = new URL(lastUrl());
    expect(url.pathname).toBe('/api/v1/calendar/earnings');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      from: '2026-12-07',
      to: '2026-12-13',
      symbol: 'AAPL',
    });
  });

  it('omite lo que no se indica', async () => {
    fetchMock.mockResolvedValue(json({ items: [] }));

    await getEarningsCalendar({ from: '2026-12-07', to: undefined });

    expect(lastUrl()).toBe('http://api.test/api/v1/calendar/earnings?from=2026-12-07');
  });

  it('respeta las opciones de la petición (sin caché)', async () => {
    fetchMock.mockResolvedValue(json({ items: [] }));

    await getEarningsCalendar({}, { cache: 'no-store' });

    expect(fetchMock.mock.calls.at(-1)?.[1]?.cache).toBe('no-store');
  });

  it('un error de la API llega como ApiError', async () => {
    fetchMock.mockResolvedValue(
      json({ statusCode: 400, message: 'El rango no puede pasar de 31 días' }, 400),
    );

    await expect(
      getEarningsCalendar({ from: '2026-01-01', to: '2026-12-31' }),
    ).rejects.toMatchObject({
      constructor: ApiError,
      status: 400,
    });
  });
});
