// @vitest-environment jsdom
import type { EarningsCalendarItem, EarningsCalendarResponse } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getEarningsCalendar } from '@/lib/api';
import {
  makeCalendar,
  makeCalendarState,
  makeEarning,
  makeEmptyDownload,
} from '@/lib/calendar/test-fixtures';
import { POLL_MAX_MS, REFRESH_INTERVAL_MS } from '@/lib/calendar/use-earnings-calendar';
import { weekEnd } from '@/lib/calendar/week';
import { NOW_TICK_MS } from '@/lib/news/use-now';
import { CalendarView, type CalendarViewProps } from './calendar-view';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getEarningsCalendar: vi.fn(),
}));

const getCalendarMock = vi.mocked(getEarningsCalendar);

const browserZone = { current: 'America/Lima' };

/** 15:00 UTC del miércoles 9 de diciembre de 2026: las 10:00 en Lima. */
const NOW = new Date('2026-12-09T15:00:00.000Z');
const WEEK = '2026-12-07';

beforeEach(() => {
  // Sin `Intl` entre lo simulado: los relojes falsos lo sustituyen y entonces la zona simulada de
  // abajo no tendría ningún efecto.
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(NOW);
  getCalendarMock.mockReset();
  // La zona del "navegador" de la prueba: Lima (GMT-5, sin cambio de hora).
  browserZone.current = 'America/Lima';
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(
    () => ({ timeZone: browserZone.current }) as Intl.ResolvedDateTimeFormatOptions,
  );
});

afterEach(() => {
  // Primero los temporizadores: si un test se pasa de tiempo, un `advanceTimersByTimeAsync` a medias
  // no debe seguir corriendo (y pintando) durante los tests siguientes.
  vi.clearAllTimers();
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function props(response: EarningsCalendarResponse | null, extra: Partial<CalendarViewProps> = {}) {
  return {
    weekParam: WEEK,
    initial: { week: WEEK, response },
    mineOnly: false,
    includeAll: false,
    ...extra,
  } satisfies CalendarViewProps;
}

function renderView(
  response: EarningsCalendarResponse | null = makeCalendar([makeEarning('AAPL')]),
  extra: Partial<CalendarViewProps> = {},
) {
  return render(<CalendarView {...props(response, extra)} />);
}

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const dayHeadings = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const day = (name: string | RegExp) => within(screen.getByRole('region', { name }));
const symbolsIn = (region: ReturnType<typeof day>) =>
  region.getAllByRole('listitem').map((card) => within(card).getAllByRole('link')[0]?.textContent);

describe('CalendarView: la semana', () => {
  it('titula la semana, agrupa por día y por momento, y enlaza a las fichas', () => {
    renderView(
      makeCalendar([
        makeEarning('AAPL', { date: '2026-12-09', hour: 'amc', revenueEstimate: 120e9 }),
        makeEarning('KO', { date: '2026-12-09', hour: 'bmo', revenueEstimate: 11e9 }),
        makeEarning('NVDA', { date: '2026-12-11', hour: 'amc' }),
      ]),
    );

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 7 al 13 de diciembre de 2026',
    );
    expect(dayHeadings()).toEqual(['Hoy · miércoles 9 de diciembre', 'viernes 11 de diciembre']);
    const wednesday = day(/miércoles 9 de diciembre/);
    expect(wednesday.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Antes de la apertura · 1',
      'Tras el cierre · 1',
    ]);
    expect(symbolsIn(wednesday)).toEqual(['KO', 'AAPL']);
    expect(wednesday.getAllByRole('link', { name: 'AAPL' })[0]?.getAttribute('href')).toBe(
      '/instrumento/AAPL',
    );
  });

  it('describe lo que hay en una línea y cita las fuentes y los periodos fiscales', () => {
    renderView();

    expect(
      screen.getByText(/Las fechas y las horas son las de la bolsa de Nueva York\./),
    ).toBeTruthy();
    expect(screen.getByText(/Los periodos son fiscales de cada empresa/)).toBeTruthy();
    expect(screen.getByText(/Estimaciones y resultados: Finnhub\./)).toBeTruthy();
  });

  it('avisa de que las cifras van en la moneda de cada empresa y de qué son los ADR', () => {
    renderView();

    expect(
      screen.getByText(
        'Cifras en la moneda en que informa cada empresa: casi siempre dólares. Las marcadas como ADR pueden usar su moneda local (las chinas, yuanes).',
      ),
    ).toBeTruthy();
  });

  it('un ADR lleva su etiqueta y las cifras siguen sin moneda, en el orden de la API', () => {
    renderView(
      makeCalendar([
        makeEarning('BABA', {
          instrument: { name: 'Alibaba Group Holding Ltd. ADR', type: 'stock' },
          revenueEstimate: 275e9,
        }),
        makeEarning('AAPL', { revenueEstimate: 120e9 }),
      ]),
    );

    const wednesday = day(/miércoles 9 de diciembre/);
    expect(symbolsIn(wednesday)).toEqual(['BABA', 'AAPL']);
    expect(
      wednesday.getAllByText('Empresa extranjera: sus cifras pueden estar en su moneda local'),
    ).toHaveLength(2); // tabla y tarjeta
    expect(document.body.textContent).not.toMatch(/USD|\$|¥/);
  });

  it('un día sin empresas no aparece', () => {
    renderView(makeCalendar([makeEarning('AAPL', { date: '2026-12-10' })]));

    expect(dayHeadings()).toEqual(['Mañana · jueves 10 de diciembre']);
  });

  it('con días de dos años, el del año nuevo lleva el año en su encabezado', () => {
    const response = makeCalendar(
      [makeEarning('A', { date: '2026-12-31' }), makeEarning('B', { date: '2027-01-01' })],
      { from: '2026-12-28', to: '2027-01-03' },
    );
    renderView(response, { weekParam: '2026-12-28', initial: { week: '2026-12-28', response } });

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 28 de diciembre de 2026 al 3 de enero de 2027',
    );
    expect(dayHeadings()).toEqual(['jueves 31 de diciembre', 'viernes 1 de enero de 2027']);
  });
});

describe('CalendarView: Hoy, Mañana y Ayer en el día local, sin desplazar los días', () => {
  const items = [
    makeEarning('MON', { date: '2026-12-07' }),
    makeEarning('TUE', { date: '2026-12-08' }),
    makeEarning('WED', { date: '2026-12-09' }),
    makeEarning('THU', { date: '2026-12-10' }),
  ];

  it('al mediodía de Lima: hoy es el 9', () => {
    renderView(makeCalendar(items));

    expect(dayHeadings()).toEqual([
      'lunes 7 de diciembre',
      'Ayer · martes 8 de diciembre',
      'Hoy · miércoles 9 de diciembre',
      'Mañana · jueves 10 de diciembre',
    ]);
  });

  it('a las 21:00 del 9 en Lima ya es el 10 en UTC, pero hoy sigue siendo el 9', async () => {
    vi.setSystemTime(new Date('2026-12-10T02:00:00.000Z'));
    renderView(makeCalendar(items));
    await flush();

    expect(dayHeadings()).toEqual([
      'lunes 7 de diciembre',
      'Ayer · martes 8 de diciembre',
      'Hoy · miércoles 9 de diciembre',
      'Mañana · jueves 10 de diciembre',
    ]);
  });

  it('a las 22:00 del 8 en Lima (el 9 en UTC) hoy es el 8 y el 9 es mañana', async () => {
    vi.setSystemTime(new Date('2026-12-09T03:00:00.000Z'));
    renderView(makeCalendar(items));
    await flush();

    expect(dayHeadings()).toEqual([
      'Ayer · lunes 7 de diciembre',
      'Hoy · martes 8 de diciembre',
      'Mañana · miércoles 9 de diciembre',
      'jueves 10 de diciembre',
    ]);
  });

  it('la fecha de cada empresa es la que da la API en cualquier zona (Auckland, Honolulu)', async () => {
    for (const zone of ['Pacific/Auckland', 'Pacific/Honolulu', 'UTC']) {
      cleanup();
      browserZone.current = zone;
      renderView(makeCalendar([makeEarning('WED', { date: '2026-12-09' })]));
      await flush();

      expect(dayHeadings()[0]).toMatch(/miércoles 9 de diciembre$/);
    }
  });

  it('el HTML del servidor no sabe qué día es hoy: sin «Hoy» y con la fecha completa', () => {
    const html = renderToString(<CalendarView {...props(makeCalendar(items))} />);

    expect(html).not.toContain('Hoy');
    expect(html).not.toContain('Mañana');
    expect(html).not.toContain('Ayer');
    expect(html).toContain('miércoles 9 de diciembre');
  });
});

describe('CalendarView: la semana por defecto (sin ?semana=)', () => {
  const defaultProps = (week: string, response = makeCalendar([makeEarning('AAPL')])) => ({
    weekParam: null,
    initial: { week, response: { ...response, from: week } },
    mineOnly: false,
    includeAll: false,
  });

  it('un miércoles es la semana de hoy y no pide nada más: lo del servidor vale', async () => {
    render(<CalendarView {...defaultProps('2026-12-07')} />);
    await flush();

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 7 al 13 de diciembre de 2026',
    );
    expect(getCalendarMock).not.toHaveBeenCalled();
    expect(
      screen
        .getAllByRole('link', { name: 'Esta semana' })
        .map((link) => link.getAttribute('aria-current')),
    ).toEqual(['true']);
  });

  it.each([
    ['sábado 12', '2026-12-12T17:00:00.000Z'],
    ['domingo 13', '2026-12-13T17:00:00.000Z'],
  ])('un %s se enseña la semana siguiente', async (_name, instant) => {
    vi.setSystemTime(new Date(instant));
    // El servidor (UTC) ya eligió la siguiente: coincide y no pide nada.
    render(<CalendarView {...defaultProps('2026-12-14')} />);
    await flush();

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 14 al 20 de diciembre de 2026',
    );
    expect(getCalendarMock).not.toHaveBeenCalled();
  });

  it('un domingo por la noche en Lima (ya lunes en UTC) sigue siendo la semana siguiente', async () => {
    vi.setSystemTime(new Date('2026-12-14T03:00:00.000Z')); // domingo 22:00 en Lima
    render(<CalendarView {...defaultProps('2026-12-14')} />);
    await flush();

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 14 al 20 de diciembre de 2026',
    );
    expect(getCalendarMock).not.toHaveBeenCalled();
  });

  it('un viernes por la noche en Lima (ya sábado en UTC) el servidor eligió la semana siguiente, pero hoy es viernes: pide la de hoy', async () => {
    vi.setSystemTime(new Date('2026-12-12T02:00:00.000Z')); // viernes 21:00 en Lima
    getCalendarMock.mockResolvedValue(makeCalendar([makeEarning('FRI', { date: '2026-12-11' })]));
    render(<CalendarView {...defaultProps('2026-12-14')} />);

    // Mientras llega, nunca se enseña lo de la otra semana.
    expect(screen.queryByText('AAPL')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Cargando el calendario…');
    await flush();

    expect(getCalendarMock).toHaveBeenCalledWith(
      { from: '2026-12-07', to: '2026-12-13' },
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 7 al 13 de diciembre de 2026',
    );
    expect(dayHeadings()).toEqual(['Hoy · viernes 11 de diciembre']);
  });

  it('la semana de hoy se fija al montar: no salta sola si la pestaña sigue abierta al cambiar de semana', async () => {
    // Viernes 11, 15:00 en Lima: la semana por defecto es la del 7 al 13.
    vi.setSystemTime(new Date('2026-12-11T20:00:00.000Z'));
    const response = makeCalendar([
      makeEarning('FRI', { date: '2026-12-11' }),
      makeEarning('SAT', { date: '2026-12-12' }),
    ]);
    getCalendarMock.mockResolvedValue(response);
    render(<CalendarView {...defaultProps('2026-12-07', response)} />);
    await flush();
    expect(dayHeadings()).toEqual([
      'Hoy · viernes 11 de diciembre',
      'Mañana · sábado 12 de diciembre',
    ]);

    // El reloj salta a las 02:00 del sábado 12 en Lima, ya pasada la medianoche (sin recorrer las
    // horas de en medio: cada tick de `useNow` pinta todo el calendario). La vista se entera del
    // nuevo día con el siguiente tick...
    vi.setSystemTime(new Date('2026-12-12T07:00:00.000Z'));
    await advance(NOW_TICK_MS);
    expect(dayHeadings()).toEqual([
      'Ayer · viernes 11 de diciembre',
      'Hoy · sábado 12 de diciembre',
    ]);

    // ...pero la semana sigue siendo la misma, también al refrescarse: sin saltar a la siguiente,
    // que es la que daría la regla del fin de semana si se volviera a calcular.
    await advance(REFRESH_INTERVAL_MS);
    expect(getCalendarMock).toHaveBeenCalledWith(
      { from: '2026-12-07', to: '2026-12-13' },
      expect.anything(),
    );
    expect(getCalendarMock).not.toHaveBeenCalledWith(
      { from: '2026-12-14', to: '2026-12-20' },
      expect.anything(),
    );
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 7 al 13 de diciembre de 2026',
    );
  });

  it('con ?semana= no se mira el día de hoy: cualquier día de la semana vale', () => {
    // `weekParam` llega ya normalizado al lunes por la página.
    renderView(makeCalendar([]), { weekParam: '2026-11-30' });

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 30 de noviembre al 6 de diciembre de 2026',
    );
    expect(
      screen
        .getAllByRole('link', { name: 'Esta semana' })
        .some((link) => link.hasAttribute('aria-current')),
    ).toBe(false);
  });
});

describe('CalendarView: filtros', () => {
  const items = [
    makeEarning('BIG', { revenueEstimate: 90e9 }),
    makeEarning('MINE', { mine: true, revenueEstimate: 5e9 }),
    makeEarning('TINY', { epsEstimate: null, revenueEstimate: null }),
    makeEarning('TINY2', { epsEstimate: null, revenueEstimate: null, date: '2026-12-10' }),
  ];
  const shown = () =>
    screen
      .getAllByRole('table')
      .flatMap((table) => within(table).queryAllByRole('link'))
      .map((link) => link.textContent);

  it('por defecto oculta las empresas sin estimaciones y dice cuántas son', () => {
    renderView(makeCalendar(items));

    expect(shown()).toEqual(['BIG', 'MINE']);
    expect(dayHeadings()).toEqual(['Hoy · miércoles 9 de diciembre']);
    expect(
      screen
        .getByRole('link', { name: 'Incluir empresas sin estimaciones (2)' })
        .getAttribute('href'),
    ).toBe('/calendario?semana=2026-12-07&todas=1');
  });

  it('con ?todas=1 las incluye (y sus días aparecen)', () => {
    renderView(makeCalendar(items), { includeAll: true });

    expect(shown()).toEqual(['BIG', 'MINE', 'TINY', 'TINY2']);
    expect(dayHeadings()).toHaveLength(2);
    expect(
      screen.getByRole('link', { name: 'Ocultar empresas sin estimaciones (2)' }),
    ).toBeTruthy();
  });

  it('con ?ver=mios solo salen mis valores', () => {
    renderView(makeCalendar(items), { mineOnly: true });

    expect(shown()).toEqual(['MINE']);
    expect(screen.getByRole('link', { name: 'Mis valores' }).getAttribute('aria-current')).toBe(
      'true',
    );
  });

  it('mis valores y empresas sin estimaciones se combinan sin ocultar nunca los míos', () => {
    renderView(
      makeCalendar([
        ...items,
        makeEarning('MINE_TINY', { mine: true, epsEstimate: null, revenueEstimate: null }),
      ]),
      { mineOnly: true },
    );

    expect(shown()).toEqual(['MINE', 'MINE_TINY']);
  });

  it('un día cuyas empresas se ocultan todas no aparece', () => {
    renderView(makeCalendar([makeEarning('BIG'), items[3]!]));

    expect(dayHeadings()).toEqual(['Hoy · miércoles 9 de diciembre']);
  });

  it('los filtros y la semana se conservan entre sí en los enlaces', () => {
    renderView(makeCalendar(items), { mineOnly: true, includeAll: true });

    expect(screen.getByRole('link', { name: 'Todas' }).getAttribute('href')).toBe(
      '/calendario?semana=2026-12-07&todas=1',
    );
    expect(screen.getByRole('link', { name: 'Semana siguiente' }).getAttribute('href')).toBe(
      '/calendario?semana=2026-12-14&ver=mios&todas=1',
    );
  });
});

describe('CalendarView: estados', () => {
  it('descargando por primera vez: «Descargando el calendario…» y se sondea cada 3 s hasta que llega', async () => {
    getCalendarMock
      .mockResolvedValueOnce(makeEmptyDownload())
      .mockResolvedValue(makeCalendar([makeEarning('AAPL')]));
    renderView(makeEmptyDownload());

    expect(screen.getByRole('status').textContent).toContain('Descargando el calendario…');
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');

    await advance(3_000);
    expect(getCalendarMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Descargando el calendario…')).toBeTruthy();

    await advance(3_000);
    expect(getCalendarMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Descargando el calendario…')).toBeNull();
    expect(dayHeadings()).toEqual(['Hoy · miércoles 9 de diciembre']);
  });

  it('pendiente (todavía sin pedir) también espera', () => {
    renderView(makeEmptyDownload({ status: 'pending', refreshing: false }));

    expect(screen.getByText('Descargando el calendario…')).toBeTruthy();
  });

  it('a los 45 s sin que llegue, avisa de que tarda más de lo normal y deja reintentar', async () => {
    getCalendarMock.mockResolvedValue(makeEmptyDownload());
    renderView(makeEmptyDownload());

    await advance(POLL_MAX_MS);

    expect(screen.getByText('Está tardando más de lo normal')).toBeTruthy();
    expect(screen.queryByText('Descargando el calendario…')).toBeNull();
    const calls = getCalendarMock.mock.calls.length;
    await advance(9_000);
    expect(getCalendarMock).toHaveBeenCalledTimes(calls);

    getCalendarMock.mockResolvedValue(makeCalendar([makeEarning('AAPL')]));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();
    expect(dayHeadings()).toEqual(['Hoy · miércoles 9 de diciembre']);
  });

  it.each([
    ['unavailable', 'status', 'El calendario no está disponible', 'Falta la clave de Finnhub.'],
    ['error', 'alert', 'No se pudo descargar el calendario', 'Finnhub respondió con un error.'],
  ] as const)(
    'si el calendario está «%s», enseña el mensaje de la API y «Reintentar»',
    (status, role, title, message) => {
      renderView(makeEmptyDownload({ status, message, refreshing: false }));

      const notice = screen.getByRole(role);
      expect(notice.textContent).toContain(title);
      expect(notice.textContent).toContain(message);
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
    },
  );

  it('«Reintentar» vuelve a pedir la semana y, si ya hay datos, los enseña', async () => {
    getCalendarMock.mockResolvedValue(makeCalendar([makeEarning('AAPL')]));
    renderView(makeEmptyDownload({ status: 'error', message: 'Falló.', refreshing: false }));

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();

    expect(getCalendarMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(dayHeadings()).toEqual(['Hoy · miércoles 9 de diciembre']);
  });

  it('semana vacía dentro de lo descargado', () => {
    renderView(makeCalendar([]));

    expect(screen.getByText('No hay presentaciones de resultados esta semana.')).toBeTruthy();
  });

  it('semana vacía con «Mis valores»: ninguno de tus valores, con enlace a Todas', () => {
    renderView(makeCalendar([]), { mineOnly: true });

    expect(
      screen.getByText('Ninguno de tus valores presenta resultados esta semana.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver todas las empresas' }).getAttribute('href')).toBe(
      '/calendario?semana=2026-12-07',
    );
  });

  it('con empresas en la semana pero ninguna mía, también', () => {
    renderView(makeCalendar([makeEarning('AAPL')]), { mineOnly: true, includeAll: true });

    expect(
      screen.getByText('Ninguno de tus valores presenta resultados esta semana.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver todas las empresas' }).getAttribute('href')).toBe(
      '/calendario?semana=2026-12-07&todas=1',
    );
  });

  it('si todas las empresas de la semana carecen de estimaciones, lo dice y ofrece incluirlas', () => {
    renderView(
      makeCalendar([
        makeEarning('TINY', { epsEstimate: null, revenueEstimate: null }),
        makeEarning('TINY2', { epsEstimate: null, revenueEstimate: null }),
      ]),
    );

    expect(
      screen.getByText('Ninguna empresa con estimaciones presenta resultados esta semana.'),
    ).toBeTruthy();
    expect(
      screen
        .getAllByRole('link', { name: 'Incluir empresas sin estimaciones (2)' })
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/calendario?semana=2026-12-07&todas=1', '/calendario?semana=2026-12-07&todas=1']);
  });

  it('ready pero sin ningún día descargado: todavía no hay datos', () => {
    renderView(
      makeCalendar([], {
        coverage: { from: null, to: null },
        state: makeCalendarState({ status: 'ready', updatedAt: null }),
      }),
    );

    expect(screen.getByText('Todavía no hay datos de esa semana.')).toBeTruthy();
  });

  it('la API caída en el servidor: el error con «Reintentar» y los controles de la semana siguen ahí', async () => {
    renderView(null);

    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar el calendario');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 7 al 13 de diciembre de 2026',
    );
    expect(screen.getByRole('link', { name: 'Semana siguiente' })).toBeTruthy();

    getCalendarMock.mockRejectedValue(new ApiError(0));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar el calendario');

    getCalendarMock.mockResolvedValue(makeCalendar([makeEarning('AAPL')]));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(dayHeadings()).toHaveLength(1);
  });

  it('una respuesta que no es el calendario cuenta como API caída', async () => {
    getCalendarMock.mockResolvedValue({} as never);
    renderView(null);

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();

    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar el calendario');
  });

  it('si falla un refresco con datos en pantalla, se quedan y se avisa', async () => {
    getCalendarMock.mockRejectedValue(new ApiError(500));
    renderView();

    await advance(REFRESH_INTERVAL_MS);

    expect(dayHeadings()).toHaveLength(1);
    expect(
      screen.getByText(
        'No se pudo actualizar el calendario: se muestran los últimos datos descargados.',
      ),
    ).toBeTruthy();
  });

  it('con datos y el estado en error, los enseña con el aviso', () => {
    renderView(
      makeCalendar([makeEarning('AAPL')], {
        state: makeCalendarState({ status: 'error', message: 'Finnhub falló.' }),
      }),
    );

    expect(dayHeadings()).toHaveLength(1);
    expect(screen.getByText(/se muestran los últimos datos descargados/)).toBeTruthy();
  });

  it('con datos y el estado unavailable, enseña el mensaje de la API como aviso', () => {
    renderView(
      makeCalendar([makeEarning('AAPL')], {
        state: makeCalendarState({ status: 'unavailable', message: 'Sin clave de Finnhub.' }),
      }),
    );

    expect(screen.getByText('Sin clave de Finnhub.')).toBeTruthy();
    expect(dayHeadings()).toHaveLength(1);
  });

  it('refresca la semana cada 15 minutos y pinta lo nuevo', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([makeEarning('AAPL'), makeEarning('MSFT', { date: '2026-12-10' })]),
    );
    renderView();
    expect(dayHeadings()).toHaveLength(1);

    await advance(REFRESH_INTERVAL_MS);

    expect(getCalendarMock).toHaveBeenCalledTimes(1);
    expect(dayHeadings()).toHaveLength(2);
  });
});

describe('CalendarView: «Actualizado hace…» y el worker parado', () => {
  it('dice cuánto hace de la última descarga completa', () => {
    renderView(
      makeCalendar([makeEarning('AAPL')], {
        state: makeCalendarState({ updatedAt: '2026-12-09T14:48:00.000Z' }),
      }),
    );

    expect(screen.getByText(/Actualizado/).textContent).toBe('Actualizado hace 12 min');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('con 3 horas o más sin descargar y nada en marcha, avisa de que el worker parece parado', () => {
    renderView(
      makeCalendar([makeEarning('AAPL')], {
        state: makeCalendarState({ updatedAt: '2026-12-09T11:55:00.000Z' }),
      }),
    );

    expect(screen.getByText(/Actualizado/).textContent).toBe('Actualizado hace 3 h');
    expect(screen.getByRole('alert').textContent).toContain(
      'El calendario no se está actualizando: el worker, el servicio que descarga los datos, parece no estar en marcha.',
    );
  });

  it('con menos de 3 horas no avisa', () => {
    renderView(
      makeCalendar([makeEarning('AAPL')], {
        state: makeCalendarState({ updatedAt: '2026-12-09T12:05:00.000Z' }),
      }),
    );

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('con una descarga en marcha no avisa, por antigua que sea la anterior', () => {
    renderView(
      makeCalendar([makeEarning('AAPL')], {
        state: makeCalendarState({ updatedAt: '2026-12-08T09:00:00.000Z', refreshing: true }),
      }),
    );

    expect(screen.getByText(/Actualizado/).textContent).toBe('Actualizado hace 1 día');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sin ninguna descarga todavía, no hay línea de actualización', () => {
    renderView(makeEmptyDownload());

    expect(screen.queryByText(/Actualizado/)).toBeNull();
  });

  it('el HTML del servidor no pinta la edad (no sabe qué hora es en el navegador)', () => {
    const html = renderToString(<CalendarView {...props(makeCalendar([makeEarning('AAPL')]))} />);

    expect(html).not.toContain('Actualizado');
  });
});

describe('CalendarView: una semana de temporada alta (1,500 empresas)', () => {
  /** 1,500 empresas repartidas en los cinco días laborables, con mis valores y sin estimaciones. */
  function bigWeek(): EarningsCalendarItem[] {
    const dates = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
    return Array.from({ length: 1_500 }, (_, i) =>
      makeEarning(`T${String(i).padStart(4, '0')}`, {
        date: dates[i % 5]!,
        hour: (['bmo', 'amc', null, 'dmh'] as const)[i % 4]!,
        revenueEstimate: i % 3 === 0 ? null : 1e9 - i * 1e5,
        epsEstimate: i % 3 === 0 ? null : 1,
        mine: i % 500 === 0,
      }),
    );
  }

  it('no se rompe: enseña como mucho las 20 más grandes de cada día y deja ver el resto', () => {
    const start = Date.now();
    renderView(makeCalendar(bigWeek()), { includeAll: true });

    expect(dayHeadings()).toHaveLength(5);
    for (const heading of dayHeadings()) {
      const region = day(heading!);
      expect(region.getAllByRole('listitem')).toHaveLength(20);
      expect(region.getByText('300 empresas')).toBeTruthy();
      expect(region.getByRole('button', { name: 'Ver las 280 restantes' })).toBeTruthy();
    }
    expect(Date.now() - start).toBeLessThan(5_000);
  });

  it('por defecto oculta las 499 sin estimaciones que no son mías y lo dice', () => {
    renderView(makeCalendar(bigWeek()));

    // 500 empresas sin cifras (i múltiplo de 3); la i = 0 es mía y no se oculta.
    expect(
      screen.getByRole('link', { name: 'Incluir empresas sin estimaciones (499)' }),
    ).toBeTruthy();
    expect(dayHeadings()).toHaveLength(5);
  });

  it('desplegar un día con 300 empresas las pinta todas', () => {
    renderView(makeCalendar(bigWeek()), { includeAll: true });

    const monday = day(/lunes 7 de diciembre/);
    fireEvent.click(monday.getByRole('button', { name: 'Ver las 280 restantes' }));

    expect(monday.getAllByRole('listitem')).toHaveLength(300);
    expect(monday.getAllByRole('row').length).toBeGreaterThan(300);
  });
});

describe('CalendarView: semanas fuera de lo descargado', () => {
  // Lo descargado va del 18 de noviembre de 2026 al 10 de marzo de 2027; "hoy" es el 9 de diciembre.
  const COVERAGE = { from: '2026-11-18', to: '2027-03-10' };

  function renderWeek(
    week: string,
    items: EarningsCalendarItem[] = [],
    coverage: { from: string | null; to: string | null } = COVERAGE,
    extra: Partial<CalendarViewProps> = {},
  ) {
    const response = makeCalendar(items, { from: week, to: weekEnd(week), coverage });
    return renderView(response, { weekParam: week, initial: { week, response }, ...extra });
  }

  describe('semana entera anterior al primer día descargado', () => {
    it('dentro de lo que se guarda: simplemente no se descargó, y dice desde cuándo hay datos', () => {
      renderWeek('2026-11-09');

      expect(
        screen.getByText(
          'No hay datos de esa semana: el calendario empieza el 18 de noviembre de 2026.',
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/solo guarda/)).toBeNull();
    });

    it('más allá de 90 días atrás: el calendario solo guarda los últimos 90 días', () => {
      renderWeek('2026-01-05');

      expect(screen.getByText('El calendario solo guarda los últimos 90 días.')).toBeTruthy();
      expect(screen.queryByText(/empieza el/)).toBeNull();
    });

    it('el límite lo marca el domingo de la semana: el 6 de septiembre ya no se guarda y el 13 sí', () => {
      // Hoy − 90 días es el 10 de septiembre de 2026.
      renderWeek('2026-08-31');
      expect(screen.getByText('El calendario solo guarda los últimos 90 días.')).toBeTruthy();

      cleanup();
      renderWeek('2026-09-07');
      expect(
        screen.getByText(/^No hay datos de esa semana: el calendario empieza el/),
      ).toBeTruthy();
    });

    it('depende del "hoy" simulado: la misma semana cae fuera de lo que se guarda un tiempo después', async () => {
      // Con hoy = 1 de marzo de 2027, hoy − 90 días es el 1 de diciembre de 2026.
      vi.setSystemTime(new Date('2027-03-01T15:00:00.000Z'));
      renderWeek('2026-11-09');
      await flush();

      expect(screen.getByText('El calendario solo guarda los últimos 90 días.')).toBeTruthy();
    });

    it('el "hoy" es el día local: a las 21:00 del 27 de febrero en Lima (ya 28 en UTC) todavía es 27', async () => {
      // Con hoy = 27 de febrero de 2027, hoy − 90 días es el domingo 29 de noviembre de 2026: la
      // semana que acaba ese domingo todavía se guarda. Con el 28 de febrero (el día en UTC) no.
      vi.setSystemTime(new Date('2027-02-28T02:00:00.000Z'));
      renderWeek('2026-11-23', [], { from: '2026-12-20', to: '2027-03-10' });
      await flush();

      expect(
        screen.getByText(
          'No hay datos de esa semana: el calendario empieza el 20 de diciembre de 2026.',
        ),
      ).toBeTruthy();
    });

    it('con "Mis valores" dice lo mismo', () => {
      renderWeek('2026-11-09', [], COVERAGE, { mineOnly: true });

      expect(
        screen.getByText(/^No hay datos de esa semana: el calendario empieza el/),
      ).toBeTruthy();
      expect(screen.queryByText(/Ninguno de tus valores/)).toBeNull();
    });

    it('el HTML del servidor no sabe el día local: usa el del servidor (UTC) para saber si la semana ya no se guarda', () => {
      const response = makeCalendar([], {
        from: '2026-01-05',
        to: '2026-01-11',
        coverage: COVERAGE,
      });
      const html = (serverToday?: string) =>
        renderToString(
          <CalendarView
            {...props(response, {
              weekParam: '2026-01-05',
              initial: { week: '2026-01-05', response },
              serverToday,
            })}
          />,
        );

      expect(html('2026-12-09')).toContain('El calendario solo guarda los últimos 90 días.');
      expect(html('2026-12-09')).not.toContain('empieza el');
      // Sin ningún "hoy" no se puede saber: se da la explicación de que no se descargó.
      expect(html()).toContain('el calendario empieza el 18 de noviembre de 2026.');
    });

    it('ya montado, manda el día local sobre el del servidor', async () => {
      // En el servidor ya era 28 de febrero (UTC) pero en Lima todavía es 27: la semana se guarda.
      vi.setSystemTime(new Date('2027-02-28T02:00:00.000Z'));
      renderWeek(
        '2026-11-23',
        [],
        { from: '2026-12-20', to: '2027-03-10' },
        { serverToday: '2027-02-28' },
      );
      await flush();

      expect(
        screen.getByText(/^No hay datos de esa semana: el calendario empieza el/),
      ).toBeTruthy();
    });
  });

  describe('semana entera posterior al último día descargado', () => {
    it('todavía no hay datos, y dice hasta cuándo llega el calendario', () => {
      renderWeek('2027-03-15');

      expect(
        screen.getByText(
          'Todavía no hay datos de esa semana: el calendario llega hasta el 10 de marzo de 2027.',
        ),
      ).toBeTruthy();
    });

    it('la semana que empieza justo el día siguiente al último descargado también', () => {
      renderWeek('2027-03-15', [], { from: '2026-11-18', to: '2027-03-14' });

      expect(
        screen.getByText(
          'Todavía no hay datos de esa semana: el calendario llega hasta el 14 de marzo de 2027.',
        ),
      ).toBeTruthy();
    });
  });

  describe('semana descargada solo en parte', () => {
    it('empieza antes del primer día descargado: enseña los días que hay y avisa desde cuándo', () => {
      renderWeek('2026-11-16', [
        makeEarning('AAPL', { date: '2026-11-18' }),
        makeEarning('MSFT', { date: '2026-11-20' }),
      ]);

      expect(screen.getByText('Datos desde el 18 de noviembre.')).toBeTruthy();
      expect(screen.queryByText(/Datos hasta/)).toBeNull();
      expect(dayHeadings()).toEqual(['miércoles 18 de noviembre', 'viernes 20 de noviembre']);
    });

    it('acaba después del último día descargado: enseña los días que hay y avisa hasta cuándo', () => {
      renderWeek('2027-03-08', [makeEarning('AAPL', { date: '2027-03-09' })]);

      expect(screen.getByText('Datos hasta el 10 de marzo.')).toBeTruthy();
      expect(screen.queryByText(/Datos desde/)).toBeNull();
      expect(dayHeadings()).toEqual(['martes 9 de marzo']);
    });

    it('si falta por los dos lados, lo dice de los dos', () => {
      renderWeek('2026-12-07', [makeEarning('AAPL', { date: '2026-12-09' })], {
        from: '2026-12-09',
        to: '2026-12-10',
      });

      expect(
        screen.getByText('Datos desde el 9 de diciembre. Datos hasta el 10 de diciembre.'),
      ).toBeTruthy();
    });

    it('sin empresas en la parte descargada: la semana vacía y la nota de lo que falta', () => {
      renderWeek('2026-11-16');

      expect(screen.getByText('No hay presentaciones de resultados esta semana.')).toBeTruthy();
      expect(screen.getByText('Datos desde el 18 de noviembre.')).toBeTruthy();
    });

    it('una semana completa no lleva ninguna nota', () => {
      renderWeek('2026-12-07', [makeEarning('AAPL')]);

      expect(screen.queryByText(/Datos desde/)).toBeNull();
      expect(screen.queryByText(/Datos hasta/)).toBeNull();
    });

    it('la nota es discreta: texto pequeño y sin aviso de alerta', () => {
      renderWeek('2026-11-16', [makeEarning('AAPL', { date: '2026-11-18' })]);

      const note = screen.getByText('Datos desde el 18 de noviembre.');
      expect(note.className).toContain('text-xs');
      expect(note.closest('[role="alert"]')).toBeNull();
    });
  });
});
