import { CALENDAR_STATUSES, type CalendarStatus } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { coverageOf, summarizeCalendarState } from './calendar-state';
import type { CalendarSyncRow } from './calendar.types';

const FETCHED = new Date('2026-12-09T16:00:00.000Z');

const row = (
  status: CalendarStatus,
  overrides: Partial<CalendarSyncRow> = {},
): CalendarSyncRow => ({
  status,
  message: null,
  fetchedAt: null,
  coveredFrom: null,
  coveredTo: null,
  ...overrides,
});

describe('summarizeCalendarState', () => {
  it('sin fila: pending, sin mensaje ni fecha y sin recarga', () => {
    expect(summarizeCalendarState(null)).toEqual({
      status: 'pending',
      message: null,
      updatedAt: null,
      refreshing: false,
    });
  });

  it('una fila pending sin descarga previa es igual que no tener fila', () => {
    expect(summarizeCalendarState(row('pending'))).toEqual(summarizeCalendarState(null));
  });

  it('ready: la fecha de la última descarga y sin mensaje', () => {
    expect(summarizeCalendarState(row('ready', { fetchedAt: FETCHED }))).toEqual({
      status: 'ready',
      message: null,
      updatedAt: '2026-12-09T16:00:00.000Z',
      refreshing: false,
    });
  });

  it('loading: refreshing es true y conserva la fecha de la descarga anterior', () => {
    expect(summarizeCalendarState(row('loading', { fetchedAt: FETCHED }))).toEqual({
      status: 'loading',
      message: null,
      updatedAt: '2026-12-09T16:00:00.000Z',
      refreshing: true,
    });
  });

  it('loading sin descarga previa: refreshing y sin fecha', () => {
    expect(summarizeCalendarState(row('loading'))).toEqual({
      status: 'loading',
      message: null,
      updatedAt: null,
      refreshing: true,
    });
  });

  it('error: muestra el mensaje y la última descarga correcta', () => {
    expect(
      summarizeCalendarState(row('error', { message: 'Finnhub no responde', fetchedAt: FETCHED })),
    ).toEqual({
      status: 'error',
      message: 'Finnhub no responde',
      updatedAt: '2026-12-09T16:00:00.000Z',
      refreshing: false,
    });
  });

  it('unavailable: muestra el mensaje', () => {
    expect(
      summarizeCalendarState(row('unavailable', { message: 'Falta la clave de Finnhub' })),
    ).toEqual({
      status: 'unavailable',
      message: 'Falta la clave de Finnhub',
      updatedAt: null,
      refreshing: false,
    });
  });

  it('error sin mensaje guardado: message es null', () => {
    expect(summarizeCalendarState(row('error')).message).toBeNull();
  });

  it.each(['pending', 'loading', 'ready'] as const)(
    '%s nunca enseña el mensaje, aunque la fila lo conserve de un error anterior',
    (status) => {
      expect(summarizeCalendarState(row(status, { message: 'Error viejo' })).message).toBeNull();
    },
  );

  it.each(CALENDAR_STATUSES)('%s: refreshing solo es true en loading', (status) => {
    expect(summarizeCalendarState(row(status)).refreshing).toBe(status === 'loading');
  });

  it('updatedAt es fetched_at, no el updated_at de la fila', () => {
    // `CalendarSyncRow` ni siquiera lleva `updated_at`: la última descarga completa es `fetchedAt`.
    const result = summarizeCalendarState(row('ready', { fetchedAt: FETCHED }));
    expect(result.updatedAt).toBe(FETCHED.toISOString());
  });
});

describe('coverageOf', () => {
  it('sin fila: todo null', () => {
    expect(coverageOf(null)).toEqual({ from: null, to: null });
  });

  it('con fila pero sin datos descargados: todo null', () => {
    expect(coverageOf(row('pending'))).toEqual({ from: null, to: null });
  });

  it('da los días como YYYY-MM-DD', () => {
    expect(
      coverageOf(
        row('ready', {
          coveredFrom: new Date('2026-11-18T00:00:00.000Z'),
          coveredTo: new Date('2027-03-10T00:00:00.000Z'),
        }),
      ),
    ).toEqual({ from: '2026-11-18', to: '2027-03-10' });
  });

  it('la cobertura se conserva en error y en loading', () => {
    const covered = {
      coveredFrom: new Date('2026-11-18T00:00:00.000Z'),
      coveredTo: new Date('2027-03-10T00:00:00.000Z'),
    };
    expect(coverageOf(row('error', covered))).toEqual({ from: '2026-11-18', to: '2027-03-10' });
    expect(coverageOf(row('loading', covered))).toEqual({ from: '2026-11-18', to: '2027-03-10' });
  });

  it('cada extremo es independiente', () => {
    expect(coverageOf(row('ready', { coveredFrom: new Date('2026-11-18T00:00:00.000Z') }))).toEqual(
      {
        from: '2026-11-18',
        to: null,
      },
    );
  });
});
