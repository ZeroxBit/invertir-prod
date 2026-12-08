import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import {
  createAlert,
  deleteAlert,
  getAlerts,
  getNotifications,
  markNotificationsRead,
  previewAlert,
  updateAlert,
} from './api';
import { makeAlert, makeAlertsResponse } from './test-utils';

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
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('alertas', () => {
  it('GET /alerts con y sin símbolo (codificado)', async () => {
    fetchMock.mockImplementation(async () => json(makeAlertsResponse()));

    await getAlerts();
    expect(lastRequest().url).toBe('http://api.test/api/v1/alerts');

    await getAlerts('EUR/USD');
    expect(lastRequest().url).toBe('http://api.test/api/v1/alerts?symbol=EUR%2FUSD');
  });

  it('POST /alerts/preview envía la condición como JSON con el umbral en texto', async () => {
    fetchMock.mockImplementation(async () =>
      json({ value: 1, reference: 2, met: false, at: null }),
    );
    const payload = {
      symbol: 'AAPL',
      condition: { kind: 'price', direction: 'above', threshold: '200.50' },
    } as const;

    await previewAlert(payload);

    const { url, init } = lastRequest();
    expect(url).toBe('http://api.test/api/v1/alerts/preview');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(payload);
  });

  it('POST /alerts crea, PATCH actualiza y DELETE borra (204 sin cuerpo)', async () => {
    fetchMock.mockResolvedValueOnce(json(makeAlert(1), 201));
    await createAlert({
      symbol: 'AAPL',
      condition: { kind: 'sma', direction: 'below', period: 50 },
      note: 'x',
    });
    expect(lastRequest().init.method).toBe('POST');

    fetchMock.mockResolvedValueOnce(json(makeAlert(1)));
    await updateAlert(1, { status: 'paused' });
    expect(lastRequest().url).toBe('http://api.test/api/v1/alerts/1');
    expect(lastRequest().init.method).toBe('PATCH');
    expect(JSON.parse(String(lastRequest().init.body))).toEqual({ status: 'paused' });

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(deleteAlert(1)).resolves.toBeUndefined();
    expect(lastRequest().init.method).toBe('DELETE');
  });

  it('un 409 llega con el mensaje en español de la API', async () => {
    fetchMock.mockResolvedValue(
      json({ statusCode: 409, message: 'Has llegado al máximo de 50 alertas.' }, 409),
    );

    const error = await createAlert({
      symbol: 'AAPL',
      condition: { kind: 'price', direction: 'above', threshold: '1' },
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).message).toBe('Has llegado al máximo de 50 alertas.');
  });
});

describe('avisos', () => {
  it('GET /notifications con unread, cursor y limit', async () => {
    fetchMock.mockImplementation(async () => json({ items: [], unreadCount: 0, nextCursor: null }));

    await getNotifications({ unread: true, cursor: 'abc', limit: 20 });
    expect(lastRequest().url).toBe(
      'http://api.test/api/v1/notifications?unread=true&cursor=abc&limit=20',
    );

    await getNotifications();
    expect(lastRequest().url).toBe('http://api.test/api/v1/notifications');
  });

  it('POST /notifications/read con ids o sin ellos (todos)', async () => {
    fetchMock.mockImplementation(async () => json({ unreadCount: 0 }));

    await markNotificationsRead({ ids: [3, 4] });
    expect(JSON.parse(String(lastRequest().init.body))).toEqual({ ids: [3, 4] });

    await expect(markNotificationsRead()).resolves.toEqual({ unreadCount: 0 });
    expect(JSON.parse(String(lastRequest().init.body))).toEqual({});
    expect(lastRequest().url).toBe('http://api.test/api/v1/notifications/read');
  });
});
