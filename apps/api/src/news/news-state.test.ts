import type { NewsStatus } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  NEWS_REQUEST_DEDUP_MS,
  hasRecentRequest,
  summarizeFeedState,
  summarizeStatusState,
} from './news-state';
import type { NewsFeedRow, NewsStatusRow } from './news.types';

const NOW = new Date('2026-12-08T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MINUTE = 60_000;

const feed = (
  category: NewsFeedRow['category'],
  status: NewsStatus,
  overrides: Partial<NewsFeedRow> = {},
): NewsFeedRow => ({
  category,
  status,
  message: null,
  fetchedAt: null,
  updatedAt: ago(MINUTE),
  ...overrides,
});

describe('summarizeFeedState', () => {
  it('sin filas: pending, sin mensaje ni fecha y sin recarga', () => {
    expect(summarizeFeedState([])).toEqual({
      status: 'pending',
      message: null,
      updatedAt: null,
      refreshing: false,
    });
  });

  it('una sola fila: su estado', () => {
    expect(summarizeFeedState([feed('general', 'ready', { fetchedAt: ago(5 * MINUTE) })])).toEqual({
      status: 'ready',
      message: null,
      updatedAt: ago(5 * MINUTE).toISOString(),
      refreshing: false,
    });
  });

  it('si alguna está ready, ready; aunque otras estén en error, cargando o no disponibles', () => {
    const rows = [
      feed('general', 'error', { message: 'Finnhub no responde' }),
      feed('crypto', 'loading'),
      feed('forex', 'unavailable', { message: 'Falta la clave' }),
      feed('merger', 'ready', { fetchedAt: ago(MINUTE) }),
    ];
    expect(summarizeFeedState(rows)).toMatchObject({ status: 'ready', message: null });
  });

  it.each([
    [['pending', 'unavailable', 'error', 'loading'], 'loading'],
    [['pending', 'unavailable', 'error'], 'error'],
    [['pending', 'unavailable'], 'unavailable'],
    [['pending', 'pending'], 'pending'],
  ] as const)(
    'sin ready, entre %j manda %s (loading, error, unavailable y pending, en ese orden)',
    (statuses, expected) => {
      const categories = ['general', 'crypto', 'forex', 'merger'] as const;
      const rows = statuses.map((status, index) =>
        feed(categories[index] ?? 'general', status, { message: 'motivo' }),
      );
      expect(summarizeFeedState(rows).status).toBe(expected);
    },
  );

  it.each([
    ['loading', ['pending']],
    ['error', ['pending', 'unavailable']],
    ['unavailable', ['pending']],
  ] as const)('%s gana a %j', (winner, others) => {
    const rows = [
      ...others.map((status, index) =>
        feed(['general', 'crypto'][index] as NewsFeedRow['category'], status),
      ),
      feed('merger', winner, { message: winner === 'loading' ? null : 'motivo' }),
    ];
    expect(summarizeFeedState(rows).status).toBe(winner);
  });

  it('el mensaje es el de la categoría que decide, y solo en error y unavailable', () => {
    expect(
      summarizeFeedState([
        feed('general', 'unavailable', { message: 'Sin clave de Finnhub' }),
        feed('crypto', 'error', { message: 'Finnhub devolvió 500' }),
      ]),
    ).toMatchObject({ status: 'error', message: 'Finnhub devolvió 500' });

    expect(
      summarizeFeedState([
        feed('general', 'unavailable', { message: 'Sin clave de Finnhub' }),
        feed('crypto', 'pending'),
      ]),
    ).toMatchObject({ status: 'unavailable', message: 'Sin clave de Finnhub' });
  });

  it('entre varias del mismo estado manda la primera, en el orden dado', () => {
    const rows = [
      feed('forex', 'error', { message: 'forex' }),
      feed('general', 'error', { message: 'general' }),
    ];
    expect(summarizeFeedState(rows).message).toBe('forex');
    expect(summarizeFeedState([...rows].reverse()).message).toBe('general');
  });

  it('ready, loading y pending nunca llevan mensaje, aunque la fila lo tenga', () => {
    for (const status of ['ready', 'loading', 'pending'] as const) {
      expect(
        summarizeFeedState([feed('general', status, { message: 'resto de un error anterior' })])
          .message,
      ).toBeNull();
    }
  });

  it('un error sin mensaje da message null', () => {
    expect(summarizeFeedState([feed('general', 'error')])).toMatchObject({
      status: 'error',
      message: null,
    });
  });

  it('updatedAt es el fetched_at más reciente de las categorías pedidas, sea cual sea su estado', () => {
    const rows = [
      feed('general', 'error', { fetchedAt: ago(3 * 60 * MINUTE), message: 'x' }),
      feed('crypto', 'ready', { fetchedAt: ago(40 * MINUTE) }),
      feed('forex', 'loading', { fetchedAt: ago(2 * MINUTE) }),
      feed('merger', 'pending', { fetchedAt: null }),
    ];
    expect(summarizeFeedState(rows).updatedAt).toBe(ago(2 * MINUTE).toISOString());
    // Aunque la más reciente sea la de una categoría que no decide el estado.
    expect(
      summarizeFeedState([
        feed('general', 'error', { fetchedAt: ago(MINUTE), message: 'x' }),
        feed('crypto', 'unavailable', { fetchedAt: ago(10 * MINUTE), message: 'y' }),
      ]),
    ).toMatchObject({ status: 'error', updatedAt: ago(MINUTE).toISOString() });
  });

  it('updatedAt es null si ninguna descarga ha terminado bien', () => {
    expect(
      summarizeFeedState([feed('general', 'loading'), feed('crypto', 'pending')]).updatedAt,
    ).toBeNull();
  });

  it('refreshing: alguna categoría está loading (aunque el estado sea ready)', () => {
    expect(
      summarizeFeedState([
        feed('general', 'ready', { fetchedAt: ago(MINUTE) }),
        feed('crypto', 'loading'),
      ]),
    ).toMatchObject({ status: 'ready', refreshing: true });
    expect(
      summarizeFeedState([feed('general', 'ready', { fetchedAt: ago(MINUTE) })]),
    ).toMatchObject({ refreshing: false });
    expect(
      summarizeFeedState([feed('general', 'error', { message: 'x' }), feed('crypto', 'pending')])
        .refreshing,
    ).toBe(false);
  });

  it('no modifica las filas que recibe', () => {
    const rows = [feed('general', 'error', { message: 'x' }), feed('crypto', 'ready')];
    const copy = structuredClone(rows);
    summarizeFeedState(rows);
    expect(rows).toEqual(copy);
  });
});

describe('hasRecentRequest', () => {
  it('sin solicitud (requested_at nulo): no', () => {
    expect(hasRecentRequest({ requestedAt: null }, NOW)).toBe(false);
  });

  it('de menos de 2 minutos: sí; a los 2 minutos exactos o más: no', () => {
    expect(hasRecentRequest({ requestedAt: ago(0) }, NOW)).toBe(true);
    expect(hasRecentRequest({ requestedAt: ago(NEWS_REQUEST_DEDUP_MS - 1) }, NOW)).toBe(true);
    expect(hasRecentRequest({ requestedAt: ago(NEWS_REQUEST_DEDUP_MS) }, NOW)).toBe(false);
    expect(hasRecentRequest({ requestedAt: ago(NEWS_REQUEST_DEDUP_MS + 1) }, NOW)).toBe(false);
  });
});

describe('summarizeStatusState', () => {
  const row = (overrides: Partial<NewsStatusRow> = {}): NewsStatusRow => ({
    status: 'ready',
    message: null,
    requestedAt: null,
    fetchedAt: ago(5 * MINUTE),
    updatedAt: ago(5 * MINUTE),
    ...overrides,
  });

  it('sin fila: pending, sin fecha y sin recarga', () => {
    expect(summarizeStatusState(null, NOW)).toEqual({
      status: 'pending',
      message: null,
      updatedAt: null,
      refreshing: false,
    });
  });

  it('ready: la fecha es la de la última descarga correcta', () => {
    expect(summarizeStatusState(row(), NOW)).toEqual({
      status: 'ready',
      message: null,
      updatedAt: ago(5 * MINUTE).toISOString(),
      refreshing: false,
    });
  });

  it('error y unavailable llevan el motivo; el resto, no', () => {
    expect(
      summarizeStatusState(row({ status: 'error', message: 'Finnhub 500' }), NOW).message,
    ).toBe('Finnhub 500');
    expect(
      summarizeStatusState(row({ status: 'unavailable', message: 'Sin clave' }), NOW).message,
    ).toBe('Sin clave');
    for (const status of ['ready', 'pending', 'loading'] as const) {
      expect(summarizeStatusState(row({ status, message: 'viejo' }), NOW).message).toBeNull();
    }
  });

  it('refreshing: loading, o solicitud pendiente de menos de 2 minutos', () => {
    expect(summarizeStatusState(row({ status: 'loading' }), NOW).refreshing).toBe(true);
    expect(summarizeStatusState(row({ requestedAt: ago(30_000) }), NOW).refreshing).toBe(true);
    expect(
      summarizeStatusState(row({ status: 'pending', requestedAt: ago(1000), fetchedAt: null }), NOW)
        .refreshing,
    ).toBe(true);
  });

  it('no refreshing: solicitud de 2 minutos o más, o sin solicitud', () => {
    expect(
      summarizeStatusState(row({ requestedAt: ago(NEWS_REQUEST_DEDUP_MS) }), NOW).refreshing,
    ).toBe(false);
    expect(summarizeStatusState(row({ status: 'error', message: 'x' }), NOW).refreshing).toBe(
      false,
    );
  });
});
