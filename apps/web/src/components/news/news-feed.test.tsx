// @vitest-environment jsdom
import type { NewsLoadState } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getInstrumentNews, getNews } from '@/lib/api';
import { makeInstrumentPage, makeLoadState, makeNews, makePage } from '@/lib/news/test-fixtures';
import { POLL_MAX_MS } from '@/lib/news/use-news-feed';
import { NewsFeed, type NewsFeedProps } from './news-feed';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getNews: vi.fn(),
  getInstrumentNews: vi.fn(),
}));

const getNewsMock = vi.mocked(getNews);
const getInstrumentNewsMock = vi.mocked(getInstrumentNews);

const browserZone = { current: 'America/Lima' };

/** 12:40 UTC del lunes 7 de diciembre de 2026: 07:40 en Lima. */
const NOW = new Date('2026-12-07T12:40:00.000Z');

beforeEach(() => {
  // Sin `Intl` entre lo simulado: los relojes falsos lo sustituyen y entonces la zona simulada de
  // abajo no tendría ningún efecto.
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(NOW);
  getNewsMock.mockReset();
  getInstrumentNewsMock.mockReset();
  // La zona del "navegador" de la prueba: Lima (GMT-5, sin cambio de hora).
  browserZone.current = 'America/Lima';
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(
    () => ({ timeZone: browserZone.current }) as Intl.ResolvedDateTimeFormatOptions,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function renderFeed(props: Partial<NewsFeedProps> = {}) {
  return render(<NewsFeed source={{ kind: 'market' }} initial={makePage([3, 2, 1])} {...props} />);
}

const state = (overrides: Partial<NewsLoadState>) => makeLoadState(overrides);
const links = () => screen.queryAllByRole('link').map((link) => link.textContent);
const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));

describe('NewsFeed: la lista', () => {
  it('muestra cada noticia con titular, medio, hora y resumen', () => {
    renderFeed();

    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(links()).toEqual([
      'Headline 3 (se abre en una pestaña nueva)',
      'Headline 2 (se abre en una pestaña nueva)',
      'Headline 1 (se abre en una pestaña nueva)',
    ]);
    expect(screen.getAllByText('Reuters')).toHaveLength(3);
    expect(screen.getByText('Summary of the story 3.')).toBeTruthy();
    expect(document.querySelectorAll('time')).toHaveLength(3);
  });

  it('agrupa por día local: Hoy, Ayer y la fecha completa, cerca de la medianoche de Lima', () => {
    const initial = makePage([], { nextCursor: null });
    initial.items = [
      // 06:00 en Lima, hoy lunes 7.
      makeNews(5, { publishedAt: '2026-12-07T11:00:00.000Z' }),
      // 23:30 del domingo 6 en Lima (en UTC ya es lunes 7).
      makeNews(4, { publishedAt: '2026-12-07T04:30:00.000Z' }),
      // 19:30 del sábado 5 en Lima (en UTC ya es domingo 6).
      makeNews(3, { publishedAt: '2026-12-06T00:30:00.000Z' }),
      makeNews(2, { publishedAt: '2026-12-04T17:00:00.000Z' }),
    ];
    renderFeed({ initial });

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Hoy', 'Ayer', 'sábado 5 de diciembre', 'viernes 4 de diciembre']);
    const day = (name: string) => within(screen.getByRole('region', { name }));
    expect(day('Hoy').getAllByRole('listitem')).toHaveLength(1);
    expect(day('Ayer').getByRole('link', { name: /Headline 4/ })).toBeTruthy();
    expect(day('Ayer').getByText('23:30')).toBeTruthy();
    expect(day('sábado 5 de diciembre').getByRole('link', { name: /Headline 3/ })).toBeTruthy();
  });

  it('los encabezados de día pueden ser h3 (dentro de la ficha)', () => {
    renderFeed({ headingLevel: 'h3' });

    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(1);
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
  });

  it('en "Todas" cada noticia lleva la etiqueta de su categoría; en un filtro, no', () => {
    const initial = makePage([2, 1]);
    initial.items = [makeNews(2, { category: 'crypto' }), makeNews(1, { category: 'merger' })];
    const { unmount } = renderFeed({ initial, showCategory: true });
    expect(screen.getByText('Cripto')).toBeTruthy();
    expect(screen.getByText('Fusiones')).toBeTruthy();
    unmount();

    renderFeed({ initial, showCategory: false });
    expect(screen.queryByText('Cripto')).toBeNull();
  });

  it('si la lista cambia de zona horaria del navegador, el día cambia con ella', () => {
    const initial = makePage([1]);
    initial.items = [makeNews(1, { publishedAt: '2026-12-07T03:30:00.000Z' })]; // 22:30 del 6 en Lima
    browserZone.current = 'UTC';
    renderFeed({ initial });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Hoy');
    cleanup();

    browserZone.current = 'America/Lima';
    renderFeed({ initial });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Ayer');
  });
});

describe('NewsFeed: Cargar más', () => {
  it('pide la página siguiente con el cursor y la añade', async () => {
    getNewsMock.mockResolvedValue(makePage([0], { nextCursor: null }));
    renderFeed({
      source: { kind: 'market', category: 'crypto' },
      initial: makePage([3, 2, 1], { nextCursor: 'c1' }),
    });
    expect(
      screen.queryByText('No hay más: se guardan las noticias de los últimos 30 días.'),
    ).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    expect(screen.getByRole('button', { name: 'Cargando…' }).hasAttribute('disabled')).toBe(true);
    await flush();

    expect(getNewsMock).toHaveBeenCalledWith(
      { category: 'crypto', limit: 20, cursor: 'c1' },
      { signal: expect.any(AbortSignal) },
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();
    expect(
      screen.getByText('No hay más: se guardan las noticias de los últimos 30 días.'),
    ).toBeTruthy();
  });

  it('un error de "Cargar más" avisa, conserva lo cargado y deja reintentar', async () => {
    getNewsMock.mockRejectedValueOnce(new Error('fallo'));
    renderFeed({ initial: makePage([3, 2, 1], { nextCursor: 'c1' }) });

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    await flush();

    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar más noticias');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);

    getNewsMock.mockResolvedValueOnce(makePage([0], { nextCursor: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();

    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('en la ficha pide las noticias del instrumento con su símbolo', async () => {
    getInstrumentNewsMock.mockResolvedValue(makeInstrumentPage('BTC/USD', [0]));
    renderFeed({
      source: { kind: 'instrument', symbol: 'BTC/USD' },
      initial: makePage([3, 2, 1], { nextCursor: 'c1' }),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    await flush();

    expect(getInstrumentNewsMock).toHaveBeenCalledWith(
      'BTC/USD',
      { limit: 20, cursor: 'c1' },
      { signal: expect.any(AbortSignal) },
    );
    expect(getNewsMock).not.toHaveBeenCalled();
  });
});

describe('NewsFeed: estados sin noticias', () => {
  it('cargando: esqueleto y "Buscando noticias…", y las noticias aparecen solas', async () => {
    getNewsMock.mockResolvedValue(makePage([2, 1]));
    renderFeed({
      initial: makePage([], {
        state: state({ status: 'pending', refreshing: true, updatedAt: null }),
      }),
    });

    const loading = screen.getByRole('status');
    expect(loading.textContent).toContain('Buscando noticias…');
    expect(loading.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByRole('button')).toBeNull();

    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));

    expect(screen.queryByText('Buscando noticias…')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('a los 45 s: "Está tardando más de lo normal" con botón de reintento', async () => {
    getNewsMock.mockResolvedValue(
      makePage([], { state: state({ status: 'loading', refreshing: true, updatedAt: null }) }),
    );
    renderFeed({
      initial: makePage([], {
        state: state({ status: 'loading', refreshing: true, updatedAt: null }),
      }),
    });

    await act(async () => void (await vi.advanceTimersByTimeAsync(POLL_MAX_MS)));

    expect(screen.getByText('Está tardando más de lo normal')).toBeTruthy();
    expect(screen.queryByText('Buscando noticias…')).toBeNull();
    const callsAtStop = getNewsMock.mock.calls.length;

    // Con las noticias por fin descargadas, el reintento las muestra.
    getNewsMock.mockResolvedValue(makePage([5, 4]));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();

    expect(getNewsMock.mock.calls.length).toBe(callsAtStop + 1);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText('Está tardando más de lo normal')).toBeNull();
  });

  it('ready sin noticias: "No hay noticias {tema} en los últimos 30 días."', () => {
    renderFeed({ initial: makePage([]), subject: 'de cripto' });

    expect(screen.getByText('No hay noticias de cripto en los últimos 30 días.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();

    renderFeed({ initial: makePage([]), subject: 'generales' });
    expect(screen.getByText('No hay noticias generales en los últimos 30 días.')).toBeTruthy();
  });

  it('ready sin noticias y sin tema: "No hay noticias en los últimos 30 días."', () => {
    renderFeed({ initial: makePage([]), subject: undefined });

    expect(screen.getByText('No hay noticias en los últimos 30 días.')).toBeTruthy();
  });

  it('unavailable sin noticias: el mensaje de la API y reintento', async () => {
    const message = 'Las noticias no están configuradas: falta la clave de Finnhub.';
    renderFeed({ initial: makePage([], { state: state({ status: 'unavailable', message }) }) });

    expect(screen.getByText('No hay noticias disponibles')).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();

    getNewsMock.mockResolvedValue(makePage([1]));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();

    expect(getNewsMock).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('error sin noticias: el mensaje de la API y reintento', () => {
    const message = 'No se pudieron descargar las noticias de Finnhub.';
    renderFeed({ initial: makePage([], { state: state({ status: 'error', message }) }) });

    expect(screen.getByRole('alert').textContent).toContain(
      'No se pudieron descargar las noticias',
    );
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });

  it('API caída (sin primera página): mensaje de error y reintento', async () => {
    getNewsMock.mockRejectedValueOnce(new Error('sin red'));
    renderFeed({ initial: null });

    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar las noticias');

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();
    // Sigue caída: se mantiene el error, sin romper nada.
    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar las noticias');

    getNewsMock.mockResolvedValueOnce(makePage([2, 1]));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
});

describe('NewsFeed: estados con noticias', () => {
  it('error CON noticias: las noticias y un aviso pequeño de que no se pudieron actualizar', () => {
    renderFeed({
      initial: makePage([3, 2, 1], {
        state: state({ status: 'error', message: 'Falló Finnhub.' }),
      }),
    });

    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toBe(
      'No se pudieron actualizar las noticias: se muestran las últimas que se descargaron.',
    );
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
  });

  it('unavailable con noticias: las noticias y el motivo', () => {
    renderFeed({
      initial: makePage([2, 1], {
        state: state({ status: 'unavailable', message: 'Sin clave de Finnhub.' }),
      }),
    });

    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('status').textContent).toBe('Sin clave de Finnhub.');
  });

  it('un refresco que falla avisa sin quitar lo cargado', async () => {
    getNewsMock.mockRejectedValue(new Error('sin red'));
    renderFeed();

    await act(async () => void (await vi.advanceTimersByTimeAsync(5 * 60_000)));

    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toContain(
      'No se pudieron actualizar las noticias',
    );
  });

  it('con una descarga en marcha y noticias, las muestra y se actualiza sola', async () => {
    getNewsMock.mockResolvedValue(makePage([4, 3, 2, 1]));
    renderFeed({ initial: makePage([3, 2, 1], { state: state({ refreshing: true }) }) });
    expect(screen.queryByText('Buscando noticias…')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);

    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));

    expect(screen.getAllByRole('listitem')).toHaveLength(4);
  });
});

describe('NewsFeed: la nota del ámbito (ficha)', () => {
  it('muestra la nota del scope de la primera página', () => {
    renderFeed({
      source: { kind: 'instrument', symbol: 'CSPX.L' },
      initial: makePage([2, 1], { scope: { kind: 'similar', symbol: 'SPY', sameIndex: true } }),
    });

    expect(screen.getByRole('note').textContent).toBe(
      'No hay noticias gratuitas de CSPX.L. Estas son las de SPY, un ETF de EE.UU. que sigue el mismo índice.',
    );
  });

  it('en las generales no hay nota', () => {
    renderFeed();

    expect(screen.queryByRole('note')).toBeNull();
  });

  it('tras un reintento con la API caída, la nota aparece cuando llega la primera página', async () => {
    getInstrumentNewsMock.mockResolvedValue(
      makeInstrumentPage('BTC/USD', [1], {
        scope: { kind: 'categories', categories: ['crypto'] },
      }),
    );
    renderFeed({ source: { kind: 'instrument', symbol: 'BTC/USD' }, initial: null });
    expect(screen.queryByRole('note')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();

    expect(screen.getByRole('note').textContent).toContain('criptomonedas en general');
  });
});

describe('NewsFeed: actualizado hace X min', () => {
  it('muestra cuánto hace de la última descarga correcta', () => {
    renderFeed({
      showFreshness: true,
      initial: makePage([1], { state: state({ updatedAt: '2026-12-07T12:28:00.000Z' }) }),
    });

    expect(screen.getByText(/^Actualizado/).textContent).toBe('Actualizado hace 12 min');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('se renueva solo con el paso del tiempo', async () => {
    renderFeed({
      showFreshness: true,
      initial: makePage([1], { state: state({ updatedAt: '2026-12-07T12:35:00.000Z' }) }),
    });
    expect(screen.getByText(/^Actualizado/).textContent).toBe('Actualizado hace 5 min');

    await act(async () => void (await vi.advanceTimersByTimeAsync(3 * 60_000)));

    expect(screen.getByText(/^Actualizado/).textContent).toBe('Actualizado hace 8 min');
  });

  it('a los 30 min avisa de que el servicio que descarga los datos parece detenido', () => {
    renderFeed({
      showFreshness: true,
      initial: makePage([1], { state: state({ updatedAt: '2026-12-07T12:05:00.000Z' }) }),
    });

    expect(screen.getByText(/^Actualizado/).textContent).toBe('Actualizado hace 35 min');
    expect(screen.getByRole('alert').textContent).toBe(
      'Las noticias no se están actualizando: el worker, el servicio que descarga los datos, parece no estar en marcha.',
    );
  });

  it('con 29 min todavía no avisa', () => {
    renderFeed({
      showFreshness: true,
      initial: makePage([1], { state: state({ updatedAt: '2026-12-07T12:11:00.000Z' }) }),
    });

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('si hay una descarga en marcha no dice que el worker esté parado', () => {
    renderFeed({
      showFreshness: true,
      initial: makePage([1], {
        state: state({ updatedAt: '2026-12-07T10:00:00.000Z', refreshing: true }),
      }),
    });

    expect(screen.getByText(/^Actualizado/).textContent).toBe('Actualizado hace 2 h');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sin showFreshness o sin descarga previa no sale', () => {
    renderFeed({
      initial: makePage([1], { state: state({ updatedAt: '2026-12-07T10:00:00.000Z' }) }),
    });
    expect(screen.queryByText(/^Actualizado/)).toBeNull();
    cleanup();

    renderFeed({
      showFreshness: true,
      initial: makePage([1], { state: state({ updatedAt: null }) }),
    });
    expect(screen.queryByText(/^Actualizado/)).toBeNull();
  });
});

describe('NewsFeed: cambiar de categoría', () => {
  it('con otra key empieza de cero y no mezcla la respuesta tardía de la anterior', async () => {
    let finishOld: (page: ReturnType<typeof makePage>) => void = () => {};
    getNewsMock.mockImplementationOnce(() => new Promise((resolve) => (finishOld = resolve)));
    const { rerender } = renderFeed({
      source: { kind: 'market', category: 'crypto' },
      initial: makePage([3, 2, 1], { nextCursor: 'c1' }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));

    rerender(
      <NewsFeed
        source={{ kind: 'market', category: 'forex' }}
        initial={makePage([103, 102], { nextCursor: 'c1' })}
      />,
    );
    await act(async () => finishOld(makePage([10, 9], { nextCursor: null })));

    expect(links()).toEqual([
      'Headline 103 (se abre en una pestaña nueva)',
      'Headline 102 (se abre en una pestaña nueva)',
    ]);
    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeTruthy();
  });
});
