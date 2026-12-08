import { NEWS_STALE_MINUTES, type NewsStatus } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  NEWS_ERROR_RETRY_MS,
  NEWS_LOADING_STUCK_MS,
  NEWS_STALE_MS,
  NEWS_UNAVAILABLE_RETRY_MS,
  decideNewsRequest,
} from './news-request-policy';
import { NEWS_REQUEST_DEDUP_MS } from './news-state';
import type { NewsStatusRow } from './news.types';

const NOW = new Date('2026-12-08T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const row = (status: NewsStatus, overrides: Partial<NewsStatusRow> = {}): NewsStatusRow => ({
  status,
  message: null,
  requestedAt: null,
  fetchedAt: null,
  updatedAt: ago(0),
  ...overrides,
});

describe('límites de la política', () => {
  it('son los del encargo', () => {
    expect(NEWS_REQUEST_DEDUP_MS).toBe(2 * MINUTE);
    expect(NEWS_ERROR_RETRY_MS).toBe(2 * MINUTE);
    expect(NEWS_UNAVAILABLE_RETRY_MS).toBe(DAY);
    expect(NEWS_LOADING_STUCK_MS).toBe(10 * MINUTE);
    expect(NEWS_STALE_MS).toBe(NEWS_STALE_MINUTES * MINUTE);
  });
});

describe('decideNewsRequest', () => {
  it('sin fila: se pide', () => {
    expect(decideNewsRequest(null, NOW)).toBe(true);
  });

  describe('con una solicitud pendiente de menos de 2 minutos: no, sea cual sea el estado', () => {
    it.each(['pending', 'loading', 'ready', 'unavailable', 'error'] as const)('%s', (status) => {
      expect(
        decideNewsRequest(row(status, { requestedAt: ago(NEWS_REQUEST_DEDUP_MS - 1) }), NOW),
      ).toBe(false);
      expect(decideNewsRequest(row(status, { requestedAt: ago(0) }), NOW)).toBe(false);
    });

    it('incluso un ready viejo y un error antiguo', () => {
      const requestedAt = ago(30_000);
      expect(decideNewsRequest(row('ready', { requestedAt, fetchedAt: ago(5 * DAY) }), NOW)).toBe(
        false,
      );
      expect(decideNewsRequest(row('error', { requestedAt, updatedAt: ago(5 * DAY) }), NOW)).toBe(
        false,
      );
    });
  });

  describe('pending', () => {
    it('se pide', () => {
      expect(decideNewsRequest(row('pending'), NOW)).toBe(true);
    });

    it('con una solicitud de exactamente 2 minutos (ya no cuenta como reciente): se pide', () => {
      expect(
        decideNewsRequest(row('pending', { requestedAt: ago(NEWS_REQUEST_DEDUP_MS) }), NOW),
      ).toBe(true);
    });
  });

  describe('loading', () => {
    it('recién escrito por el worker: no se pide', () => {
      expect(decideNewsRequest(row('loading'), NOW)).toBe(false);
    });

    it('sin solicitud pendiente y sin cambios desde hace MÁS de 10 minutos: se da por colgado', () => {
      expect(
        decideNewsRequest(row('loading', { updatedAt: ago(NEWS_LOADING_STUCK_MS) }), NOW),
      ).toBe(false);
      expect(
        decideNewsRequest(row('loading', { updatedAt: ago(NEWS_LOADING_STUCK_MS + 1) }), NOW),
      ).toBe(true);
    });

    it('con una solicitud pendiente (aunque sea de hace 2 minutos o más) nunca se da por colgado', () => {
      expect(
        decideNewsRequest(
          row('loading', { requestedAt: ago(5 * MINUTE), updatedAt: ago(DAY) }),
          NOW,
        ),
      ).toBe(false);
    });
  });

  describe('ready', () => {
    it('con datos de hace menos de NEWS_STALE_MINUTES: no; justo en el límite: no; pasado: sí', () => {
      expect(decideNewsRequest(row('ready', { fetchedAt: ago(NEWS_STALE_MS - 1) }), NOW)).toBe(
        false,
      );
      expect(decideNewsRequest(row('ready', { fetchedAt: ago(NEWS_STALE_MS) }), NOW)).toBe(false);
      expect(decideNewsRequest(row('ready', { fetchedAt: ago(NEWS_STALE_MS + 1) }), NOW)).toBe(
        true,
      );
    });

    it('sin fecha de descarga: se pide', () => {
      expect(decideNewsRequest(row('ready', { fetchedAt: null }), NOW)).toBe(true);
    });

    it('no depende de updated_at', () => {
      expect(
        decideNewsRequest(row('ready', { fetchedAt: ago(MINUTE), updatedAt: ago(30 * DAY) }), NOW),
      ).toBe(false);
    });

    it('con una solicitud antigua (2 minutos o más) y datos frescos: no', () => {
      expect(
        decideNewsRequest(
          row('ready', { requestedAt: ago(NEWS_REQUEST_DEDUP_MS), fetchedAt: ago(MINUTE) }),
          NOW,
        ),
      ).toBe(false);
    });
  });

  describe('error', () => {
    it('se pide si el error tiene MÁS de 2 minutos (updated_at)', () => {
      expect(
        decideNewsRequest(row('error', { updatedAt: ago(NEWS_ERROR_RETRY_MS - 1) }), NOW),
      ).toBe(false);
      expect(decideNewsRequest(row('error', { updatedAt: ago(NEWS_ERROR_RETRY_MS) }), NOW)).toBe(
        false,
      );
      expect(
        decideNewsRequest(row('error', { updatedAt: ago(NEWS_ERROR_RETRY_MS + 1) }), NOW),
      ).toBe(true);
    });
  });

  describe('unavailable', () => {
    it('se pide si lleva MÁS de 1 día así (updated_at)', () => {
      expect(
        decideNewsRequest(
          row('unavailable', { updatedAt: ago(NEWS_UNAVAILABLE_RETRY_MS - 1) }),
          NOW,
        ),
      ).toBe(false);
      expect(
        decideNewsRequest(row('unavailable', { updatedAt: ago(NEWS_UNAVAILABLE_RETRY_MS) }), NOW),
      ).toBe(false);
      expect(
        decideNewsRequest(
          row('unavailable', { updatedAt: ago(NEWS_UNAVAILABLE_RETRY_MS + 1) }),
          NOW,
        ),
      ).toBe(true);
    });
  });

  it('el reloj manda: la misma fila da otra decisión más tarde', () => {
    const fresh = row('ready', { fetchedAt: NOW });
    expect(decideNewsRequest(fresh, NOW)).toBe(false);
    expect(decideNewsRequest(fresh, new Date(NOW.getTime() + NEWS_STALE_MS + 1))).toBe(true);
  });
});
