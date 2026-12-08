import {
  FUNDAMENTALS_STALE_DAYS,
  FUNDAMENTALS_STATUSES,
  type FundamentalsStatus,
} from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  ERROR_RETRY_MS,
  REQUEST_DEDUP_MS,
  STALE_MS,
  UNAVAILABLE_RETRY_MS,
  decideRequest,
  hasPendingRequest,
  type StatusSnapshot,
} from './request-policy';

const NOW = new Date('2026-12-07T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function snapshot(overrides: Partial<StatusSnapshot> = {}): StatusSnapshot {
  return {
    status: 'ready',
    requestedAt: null,
    secFetchedAt: ago(DAY),
    updatedAt: ago(DAY),
    ...overrides,
  };
}

describe('constantes', () => {
  it('la solicitud pendiente se deduplica 2 minutos; error, 1 hora; unavailable, 30 días; ready, 7 días', () => {
    expect(REQUEST_DEDUP_MS).toBe(2 * MINUTE);
    expect(ERROR_RETRY_MS).toBe(HOUR);
    expect(UNAVAILABLE_RETRY_MS).toBe(30 * DAY);
    expect(FUNDAMENTALS_STALE_DAYS).toBe(7);
    expect(STALE_MS).toBe(7 * DAY);
  });
});

describe('hasPendingRequest', () => {
  it('sin requested_at no hay solicitud', () => {
    expect(hasPendingRequest({ requestedAt: null, secFetchedAt: null })).toBe(false);
    expect(hasPendingRequest({ requestedAt: null, secFetchedAt: ago(DAY) })).toBe(false);
  });

  it('con requested_at y sin carga de la SEC, está pendiente', () => {
    expect(hasPendingRequest({ requestedAt: ago(MINUTE), secFetchedAt: null })).toBe(true);
  });

  it('está pendiente si se pidió DESPUÉS de la última carga', () => {
    expect(hasPendingRequest({ requestedAt: ago(MINUTE), secFetchedAt: ago(DAY) })).toBe(true);
  });

  it('no lo está si la carga es posterior a la solicitud, o del mismo instante', () => {
    expect(hasPendingRequest({ requestedAt: ago(DAY), secFetchedAt: ago(HOUR) })).toBe(false);
    expect(hasPendingRequest({ requestedAt: ago(HOUR), secFetchedAt: ago(HOUR) })).toBe(false);
  });
});

describe('decideRequest', () => {
  describe('sin fila', () => {
    it('se pide (missing)', () => {
      expect(decideRequest(null, NOW)).toBe('missing');
    });
  });

  describe('ready', () => {
    it('con datos de hace menos de 7 días no se pide', () => {
      expect(decideRequest(snapshot({ secFetchedAt: ago(DAY) }), NOW)).toBeNull();
      expect(decideRequest(snapshot({ secFetchedAt: ago(6 * DAY + 23 * HOUR) }), NOW)).toBeNull();
    });

    it('con datos de hace EXACTAMENTE 7 días todavía no se pide', () => {
      expect(decideRequest(snapshot({ secFetchedAt: ago(7 * DAY) }), NOW)).toBeNull();
    });

    it('con datos de hace más de 7 días se pide (stale)', () => {
      expect(decideRequest(snapshot({ secFetchedAt: ago(7 * DAY + SECOND) }), NOW)).toBe('stale');
      expect(decideRequest(snapshot({ secFetchedAt: ago(40 * DAY) }), NOW)).toBe('stale');
    });

    it('si no consta cuándo se cargaron, se pide (stale)', () => {
      expect(decideRequest(snapshot({ secFetchedAt: null }), NOW)).toBe('stale');
    });

    it('con datos viejos y una solicitud pendiente de hace menos de 2 minutos, no se repite', () => {
      const pending = snapshot({ secFetchedAt: ago(10 * DAY), requestedAt: ago(MINUTE) });

      expect(decideRequest(pending, NOW)).toBeNull();
    });

    it('con datos viejos y una solicitud pendiente de hace más de 2 minutos, se vuelve a pedir', () => {
      const lost = snapshot({ secFetchedAt: ago(10 * DAY), requestedAt: ago(3 * MINUTE) });

      expect(decideRequest(lost, NOW)).toBe('stale');
    });

    it('una solicitud de hace EXACTAMENTE 2 minutos ya no cuenta como reciente', () => {
      const edge = snapshot({ secFetchedAt: ago(10 * DAY), requestedAt: ago(2 * MINUTE) });

      expect(decideRequest(edge, NOW)).toBe('stale');
    });

    it('una solicitud ya atendida (carga posterior) no frena la siguiente cuando los datos vuelven a envejecer', () => {
      const served = snapshot({ secFetchedAt: ago(8 * DAY), requestedAt: ago(9 * DAY) });

      expect(decideRequest(served, NOW)).toBe('stale');
    });
  });

  describe('pending', () => {
    it('se pide (missing) si no hay solicitud', () => {
      expect(decideRequest(snapshot({ status: 'pending', secFetchedAt: null }), NOW)).toBe(
        'missing',
      );
    });

    it('no se repite con una solicitud de hace menos de 2 minutos', () => {
      const pending = snapshot({
        status: 'pending',
        secFetchedAt: null,
        requestedAt: ago(30 * SECOND),
      });

      expect(decideRequest(pending, NOW)).toBeNull();
    });

    it('se repite con una solicitud de hace más de 2 minutos (el worker la perdió)', () => {
      const lost = snapshot({
        status: 'pending',
        secFetchedAt: null,
        requestedAt: ago(5 * MINUTE),
      });

      expect(decideRequest(lost, NOW)).toBe('missing');
    });
  });

  describe('loading', () => {
    it('nunca se pide: el worker está cargando', () => {
      expect(decideRequest(snapshot({ status: 'loading', secFetchedAt: null }), NOW)).toBeNull();
      expect(
        decideRequest(
          snapshot({ status: 'loading', secFetchedAt: null, requestedAt: ago(10 * MINUTE) }),
          NOW,
        ),
      ).toBeNull();
    });
  });

  describe('error', () => {
    it('con un error de hace menos de 1 hora no se pide', () => {
      expect(
        decideRequest(snapshot({ status: 'error', updatedAt: ago(30 * MINUTE) }), NOW),
      ).toBeNull();
    });

    it('con un error de hace EXACTAMENTE 1 hora todavía no se pide', () => {
      expect(decideRequest(snapshot({ status: 'error', updatedAt: ago(HOUR) }), NOW)).toBeNull();
    });

    it('con un error de hace más de 1 hora se pide (missing)', () => {
      expect(decideRequest(snapshot({ status: 'error', updatedAt: ago(HOUR + SECOND) }), NOW)).toBe(
        'missing',
      );
    });

    it('un error viejo con una solicitud pendiente reciente no se repite', () => {
      const status = snapshot({
        status: 'error',
        secFetchedAt: null,
        updatedAt: ago(5 * HOUR),
        requestedAt: ago(MINUTE),
      });

      expect(decideRequest(status, NOW)).toBeNull();
    });
  });

  describe('unavailable', () => {
    it('con menos de 30 días no se pide', () => {
      expect(
        decideRequest(snapshot({ status: 'unavailable', updatedAt: ago(29 * DAY) }), NOW),
      ).toBeNull();
    });

    it('con EXACTAMENTE 30 días todavía no se pide', () => {
      expect(
        decideRequest(snapshot({ status: 'unavailable', updatedAt: ago(30 * DAY) }), NOW),
      ).toBeNull();
    });

    it('con más de 30 días se pide (missing)', () => {
      expect(
        decideRequest(snapshot({ status: 'unavailable', updatedAt: ago(30 * DAY + SECOND) }), NOW),
      ).toBe('missing');
    });
  });

  it('la matriz cubre todos los estados', () => {
    for (const status of FUNDAMENTALS_STATUSES satisfies readonly FundamentalsStatus[]) {
      expect(() => decideRequest(snapshot({ status }), NOW)).not.toThrow();
    }
  });
});
