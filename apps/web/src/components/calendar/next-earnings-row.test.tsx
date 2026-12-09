// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getEarningsCalendar } from '@/lib/api';
import { makeCalendar, makeEarning } from '@/lib/calendar/test-fixtures';
import { NextEarningsRow } from './next-earnings-row';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getEarningsCalendar: vi.fn(),
}));

const getCalendarMock = vi.mocked(getEarningsCalendar);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 02:00 UTC del 10 de dic: en Lima todavía es el 9 por la noche.
  vi.setSystemTime(new Date('2026-12-10T02:00:00.000Z'));
  getCalendarMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Renderiza la fila dentro de una lista de datos clave, como en la ficha. */
async function renderRow(type: 'stock' | 'etf' = 'stock', symbol = 'AAPL') {
  const element = await NextEarningsRow({ symbol, type });
  return render(<dl>{element as ReactElement | null}</dl>);
}

describe('NextEarningsRow', () => {
  it('con hora: «27 ene 2027 · tras el cierre», enlazado a esa semana del calendario', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([makeEarning('AAPL', { date: '2027-01-27', hour: 'amc' })]),
    );
    await renderRow();

    expect(screen.getByText('Próximos resultados').tagName).toBe('DT');
    const link = screen.getByRole('link', { name: '27 ene 2027 · tras el cierre' });
    expect(link.getAttribute('href')).toBe('/calendario?semana=2027-01-25');
  });

  it.each([
    ['bmo', '27 ene 2027 · antes de la apertura'],
    ['dmh', '27 ene 2027 · durante la sesión'],
  ] as const)('con la hora «%s»: «%s»', async (hour, text) => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([makeEarning('AAPL', { date: '2027-01-27', hour })]),
    );
    await renderRow();

    expect(screen.getByRole('link').textContent).toBe(text);
  });

  it('sin hora confirmada: solo la fecha', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([makeEarning('AAPL', { date: '2027-01-27', hour: null })]),
    );
    await renderRow();

    expect(screen.getByRole('link').textContent).toBe('27 ene 2027');
  });

  it('el lunes y el domingo de una semana enlazan a la misma semana; y el 1 de enero a la de 2026', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([makeEarning('AAPL', { date: '2027-01-01', hour: null })]),
    );
    await renderRow();

    expect(screen.getByRole('link').textContent).toBe('1 ene 2027');
    expect(screen.getByRole('link').getAttribute('href')).toBe('/calendario?semana=2026-12-28');
  });

  it('pide la empresa desde hoy (UTC) hasta 91 días después, sin caché', async () => {
    getCalendarMock.mockResolvedValue(makeCalendar([]));
    await renderRow('stock', 'BRK.B');

    expect(getCalendarMock).toHaveBeenCalledWith(
      { symbol: 'BRK.B', from: '2026-12-10', to: '2027-03-11' },
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('si hay varias, enseña la primera', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([
        makeEarning('AAPL', { date: '2027-01-27' }),
        makeEarning('AAPL', { date: '2027-04-28' }),
      ]),
    );
    await renderRow();

    expect(screen.getByRole('link').textContent).toContain('27 ene 2027');
  });

  it('salta la de hoy si ya tiene datos reales: la empresa presentó esta mañana y toca la siguiente', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([
        makeEarning('AAPL', {
          date: '2026-12-10',
          hour: 'bmo',
          epsActual: 2.4,
          revenueActual: 120e9,
        }),
        makeEarning('AAPL', { date: '2027-01-27', hour: 'amc' }),
      ]),
    );
    await renderRow();

    expect(screen.getByRole('link').textContent).toBe('27 ene 2027 · tras el cierre');
  });

  it('si la única presentación del rango ya se publicó, no hay fila', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([makeEarning('AAPL', { date: '2026-12-10', hour: 'bmo', epsActual: 2.4 })]),
    );
    await renderRow();

    expect(screen.queryByText('Próximos resultados')).toBeNull();
  });

  it('sin ninguna presentación, no hay fila', async () => {
    getCalendarMock.mockResolvedValue(makeCalendar([]));
    await renderRow();

    expect(screen.queryByText('Próximos resultados')).toBeNull();
    expect(document.querySelector('dl')?.children).toHaveLength(0);
  });

  it.each([
    ['la API responde con un error', () => getCalendarMock.mockRejectedValue(new ApiError(500))],
    ['no hay red', () => getCalendarMock.mockRejectedValue(new ApiError(0))],
    ['pasa algo inesperado', () => getCalendarMock.mockRejectedValue(new RangeError('bug'))],
    ['la respuesta no es el calendario', () => getCalendarMock.mockResolvedValue({} as never)],
  ])('si %s, no hay fila y no se rompe nada', async (_name, fail) => {
    fail();
    await renderRow();

    expect(screen.queryByText('Próximos resultados')).toBeNull();
  });

  it('un ETF no tiene resultados: no hay fila y ni se pregunta a la API', async () => {
    await renderRow('etf', 'SPY');

    expect(getCalendarMock).not.toHaveBeenCalled();
    expect(screen.queryByText('Próximos resultados')).toBeNull();
  });
});
