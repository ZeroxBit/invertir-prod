// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getEarningsCalendar } from '@/lib/api';
import { makeCalendar, makeEarning, makeEmptyDownload } from '@/lib/calendar/test-fixtures';
import CalendarioPage, { metadata } from './page';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getEarningsCalendar: vi.fn(),
}));

const getCalendarMock = vi.mocked(getEarningsCalendar);

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  // Miércoles 9 de diciembre de 2026, 15:00 UTC.
  vi.setSystemTime(new Date('2026-12-09T15:00:00.000Z'));
  getCalendarMock.mockReset();
  getCalendarMock.mockResolvedValue(makeCalendar([makeEarning('AAPL')]));
});

afterEach(() => {
  // Primero los temporizadores: nada de un test que se pase de tiempo debe seguir corriendo después.
  vi.clearAllTimers();
  cleanup();
  vi.useRealTimers();
});

async function renderPage(
  params: { semana?: string | string[]; ver?: string | string[]; todas?: string | string[] } = {},
) {
  const element = await CalendarioPage({ searchParams: Promise.resolve(params) });
  return render(element as ReactElement);
}

describe('/calendario', () => {
  it('tiene título propio y ya no es el contenido provisional «Próximamente»', async () => {
    await renderPage();

    expect(metadata.title).toBe('Calendario de resultados');
    expect(screen.queryByText('Próximamente')).toBeNull();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Calendario de resultados' }),
    ).toBeTruthy();
  });

  it('dice en una línea qué es y de dónde salen los datos', async () => {
    await renderPage();

    expect(
      screen.getByText(
        'Empresas de EE.UU. que presentan resultados trimestrales, con las fechas de la bolsa de Nueva York y las estimaciones de Finnhub.',
      ),
    ).toBeTruthy();
  });

  it('sin ?semana= pide al servidor la semana de hoy, sin caché', async () => {
    await renderPage();

    expect(getCalendarMock).toHaveBeenCalledTimes(1);
    expect(getCalendarMock).toHaveBeenCalledWith(
      { from: '2026-12-07', to: '2026-12-13' },
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 7 al 13 de diciembre de 2026',
    );
  });

  it.each([
    ['sábado', '2026-12-12T12:00:00.000Z'],
    ['domingo', '2026-12-13T12:00:00.000Z'],
  ])('sin ?semana= en %s pide la semana siguiente', async (_name, instant) => {
    vi.setSystemTime(new Date(instant));
    await renderPage();

    expect(getCalendarMock).toHaveBeenCalledWith(
      { from: '2026-12-14', to: '2026-12-20' },
      expect.anything(),
    );
  });

  it.each([
    ['2026-12-07', '2026-12-07', '2026-12-13'],
    ['2026-12-09', '2026-12-07', '2026-12-13'], // cualquier día de la semana vale
    ['2026-12-13', '2026-12-07', '2026-12-13'],
    ['2027-01-01', '2026-12-28', '2027-01-03'], // cruza el año
  ])('?semana=%s pide de %s a %s', async (semana, from, to) => {
    await renderPage({ semana });

    expect(getCalendarMock).toHaveBeenCalledWith({ from, to }, expect.anything());
  });

  it.each(['hoy', '2026-02-30', '', ['2026-12-07', '2026-12-14']])(
    'un ?semana= inválido (%j) equivale a no ponerlo',
    async (semana) => {
      await renderPage({ semana });

      expect(getCalendarMock).toHaveBeenCalledWith(
        { from: '2026-12-07', to: '2026-12-13' },
        expect.anything(),
      );
    },
  );

  it('pinta la semana pedida en el servidor y los controles', async () => {
    await renderPage({ semana: '2026-12-14' });

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 14 al 20 de diciembre de 2026',
    );
    const nav = within(screen.getByRole('navigation', { name: 'Semana' }));
    expect(nav.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/calendario?semana=2026-12-07',
      '/calendario',
      '/calendario?semana=2026-12-21',
    ]);
  });

  it('?ver=mios y ?todas=1 llegan a la vista y los enlaces los conservan', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([makeEarning('MINE', { mine: true }), makeEarning('OTHER')]),
    );
    await renderPage({ semana: '2026-12-07', ver: 'mios', todas: '1' });

    expect(screen.getAllByRole('link', { name: 'MINE' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'OTHER' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Semana anterior' }).getAttribute('href')).toBe(
      '/calendario?semana=2026-11-30&ver=mios&todas=1',
    );
  });

  it('una semana de antes de lo descargado dice desde cuándo hay datos, o que solo se guardan 90 días', async () => {
    const coverage = { from: '2026-11-18', to: '2027-03-10' };
    getCalendarMock.mockResolvedValue(
      makeCalendar([], { from: '2026-11-09', to: '2026-11-15', coverage }),
    );
    await renderPage({ semana: '2026-11-09' });
    expect(
      screen.getByText(
        'No hay datos de esa semana: el calendario empieza el 18 de noviembre de 2026.',
      ),
    ).toBeTruthy();

    cleanup();
    getCalendarMock.mockResolvedValue(
      makeCalendar([], { from: '2026-01-05', to: '2026-01-11', coverage }),
    );
    await renderPage({ semana: '2026-01-05' });
    expect(screen.getByText('El calendario solo guarda los últimos 90 días.')).toBeTruthy();
  });

  it('descargando: «Descargando el calendario…»', async () => {
    getCalendarMock.mockResolvedValue(makeEmptyDownload());
    await renderPage();

    expect(screen.getByText('Descargando el calendario…')).toBeTruthy();
  });

  it.each([
    ['la API responde con un error', () => getCalendarMock.mockRejectedValue(new ApiError(500))],
    ['la API no responde', () => getCalendarMock.mockRejectedValue(new ApiError(0))],
    ['la respuesta no es el calendario', () => getCalendarMock.mockResolvedValue({} as never)],
  ])('si %s, la página sigue y ofrece reintentar (no se rompe)', async (_name, fail) => {
    fail();
    await renderPage();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Calendario de resultados' }),
    ).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar el calendario');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Semana siguiente' })).toBeTruthy();
  });
});
