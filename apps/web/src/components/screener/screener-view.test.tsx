// @vitest-environment jsdom
import {
  parseScreenerParams,
  type SavedScreen,
  type ScreenerResponse,
  type ScreenerRow,
} from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createSavedScreen,
  deleteSavedScreen,
  getSavedScreens,
  updateSavedScreen,
} from '@/lib/api';
import {
  makeEmptyRow,
  makeRow,
  makeSaved,
  makeScreenerResponse,
} from '@/lib/screener/test-fixtures';
import { ScreenerView } from './screener-view';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getSavedScreens: vi.fn(),
  createSavedScreen: vi.fn(),
  updateSavedScreen: vi.fn(),
  deleteSavedScreen: vi.fn(),
}));

const getSavedMock = vi.mocked(getSavedScreens);
const createMock = vi.mocked(createSavedScreen);
const updateMock = vi.mocked(updateSavedScreen);
const deleteMock = vi.mocked(deleteSavedScreen);

beforeEach(() => {
  router.push.mockReset();
  router.refresh.mockReset();
  for (const mock of [getSavedMock, createMock, updateMock, deleteMock]) mock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ROWS = [makeRow('AAPL'), makeRow('MSFT', { name: 'Microsoft', mine: true })];

interface Setup {
  search?: string;
  response?: ScreenerResponse | null;
  saved?: SavedScreen[] | null;
}

function viewElement({ search = '', response, saved = [] }: Setup = {}) {
  const query = parseScreenerParams(new URLSearchParams(search)).query;
  return (
    <ScreenerView
      query={query}
      response={response === undefined ? makeScreenerResponse(ROWS) : response}
      initialSaved={saved}
    />
  );
}

const renderView = (setup: Setup = {}) => render(viewElement(setup));

const panelButton = () => screen.getByRole('button', { name: /^Filtros/ });
const panel = () => document.getElementById(panelButton().getAttribute('aria-controls') ?? '');

describe('panel de filtros', () => {
  it('el botón «Filtros» cuenta los filtros activos de la URL', () => {
    renderView();
    expect(panelButton().textContent).toBe('Filtros▼');
    cleanup();

    renderView({ search: 'pe_max=20' });
    expect(panelButton().textContent).toBe('Filtros (1 activo)▼');
    cleanup();

    renderView({ search: 'tipo=etf&pe_max=20&ver=mios&orden=rsi&vista=tecnico' });
    expect(panelButton().textContent).toBe('Filtros (3 activos)▼');
  });

  it('en el móvil el panel empieza cerrado y el botón lo abre y lo cierra', () => {
    renderView();

    expect(panelButton().getAttribute('aria-expanded')).toBe('false');
    // Cerrado: oculto, salvo desde 1280 px, donde es una columna fija.
    expect(panel()?.className).toContain('hidden');
    expect(panel()?.className).toContain('xl:block');

    fireEvent.click(panelButton());
    expect(panelButton().getAttribute('aria-expanded')).toBe('true');
    expect(panel()?.className).not.toContain('hidden');

    fireEvent.click(panelButton());
    expect(panelButton().getAttribute('aria-expanded')).toBe('false');
    expect(panel()?.className).toContain('hidden');
  });

  it('el botón solo se ve por debajo de 1280 px y el panel contiene los filtros y «Mis filtros»', () => {
    renderView({ saved: [makeSaved(1, 'Grandes')] });

    expect(panelButton().className).toContain('xl:hidden');
    expect(within(panel() as HTMLElement).getByRole('form', { name: 'Filtros' })).toBeTruthy();
    expect(
      within(panel() as HTMLElement).getByRole('heading', { name: /^Mis filtros/ }),
    ).toBeTruthy();
  });

  it('«Aplicar» navega a la URL nueva sin desplazar la página y cierra el panel', () => {
    renderView({ search: 'orden=rsi&vista=tecnico' });
    fireEvent.click(panelButton());

    fireEvent.change(screen.getByLabelText('P/E, máximo'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(router.push).toHaveBeenCalledWith('/screener?pe_max=20&orden=rsi&vista=tecnico', {
      scroll: false,
    });
    expect(panelButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('si la URL cambia (un atajo, una vista, un filtro guardado) el panel se cierra, y si no cambia sigue abierto', () => {
    const { rerender } = renderView({ search: 'pe_max=20' });
    fireEvent.click(panelButton());
    expect(panelButton().getAttribute('aria-expanded')).toBe('true');

    // El mismo resultado (las props llegan otra vez): el panel no se toca.
    rerender(viewElement({ search: 'pe_max=20' }));
    expect(panelButton().getAttribute('aria-expanded')).toBe('true');

    rerender(viewElement({ search: 'rsi_max=30&orden=rsi&dir=asc&vista=tecnico' }));
    expect(panelButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('«Limpiar» navega sin filtros y conserva el orden y la vista', () => {
    renderView({ search: 'pe_max=20&orden=rsi&vista=tecnico' });

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }));

    expect(router.push).toHaveBeenCalledWith('/screener?orden=rsi&vista=tecnico', {
      scroll: false,
    });
  });

  it('las bolsas y las industrias del panel salen de las opciones de la respuesta', () => {
    renderView({
      response: makeScreenerResponse(ROWS, {
        options: { exchanges: ['NASDAQ', 'NYSE'], industries: ['Software'] },
      }),
    });

    expect(screen.getByRole('checkbox', { name: 'NYSE' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Software' })).toBeTruthy();
  });
});

describe('atajos y vistas', () => {
  it('los atajos son enlaces a su consulta, serializada con shared', () => {
    renderView();

    const nav = within(screen.getByRole('navigation', { name: 'Atajos' }));
    expect(nav.getByRole('link', { name: 'Sobreventa (RSI < 30)' }).getAttribute('href')).toBe(
      '/screener?rsi_max=30&orden=rsi&dir=asc&vista=tecnico',
    );
    expect(nav.getByRole('link', { name: 'Sobrecompra (RSI > 70)' }).getAttribute('href')).toBe(
      '/screener?rsi_min=70&orden=rsi&vista=tecnico',
    );
    expect(
      nav.getByRole('link', { name: 'Grandes empresas (> 200 mil M)' }).getAttribute('href'),
    ).toBe('/screener?cap_min=200000');
    expect(nav.getByRole('link', { name: 'Dividendo > 3 %' }).getAttribute('href')).toBe(
      '/screener?div_min=3&orden=div&vista=fundamentales',
    );
    expect(
      nav.getByRole('link', { name: 'Cerca de máximos (a menos del 5 %)' }).getAttribute('href'),
    ).toBe('/screener?maximo_min=-5&orden=maximo&vista=tecnico');
  });

  it('el atajo cuya consulta es la de la URL lleva aria-current', () => {
    renderView({ search: 'cap_min=200000' });

    const nav = within(screen.getByRole('navigation', { name: 'Atajos' }));
    expect(nav.getByRole('link', { name: /Grandes empresas/ }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(nav.getByRole('link', { name: /Sobreventa/ }).hasAttribute('aria-current')).toBe(false);
  });

  it('las cuatro vistas son enlaces que conservan filtros y orden; la activa lleva aria-current', () => {
    renderView({ search: 'pe_max=20&orden=pe&vista=tecnico' });

    const nav = within(screen.getByRole('navigation', { name: 'Vistas de la tabla' }));
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Resumen',
      'Fundamentales',
      'Técnico',
      'Rendimiento',
    ]);
    expect(nav.getByRole('link', { name: 'Técnico' }).getAttribute('aria-current')).toBe('page');
    expect(nav.getByRole('link', { name: 'Resumen' }).getAttribute('href')).toBe(
      '/screener?pe_max=20&orden=pe',
    );
    expect(nav.getByRole('link', { name: 'Rendimiento' }).getAttribute('href')).toBe(
      '/screener?pe_max=20&orden=pe&vista=rendimiento',
    );
  });

  it('la tabla enseña las columnas de la vista de la URL', () => {
    renderView({ search: 'vista=rendimiento' });

    expect(screen.getByRole('columnheader', { name: /^3 meses/ })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: /^Capitalización/ })).toBeNull();
  });
});

describe('resumen sobre la tabla', () => {
  it('«N de M valores» con los que cumplen y los del universo', () => {
    renderView({ response: makeScreenerResponse(ROWS, { universe: 120, matched: 2 }) });

    expect(screen.getByTestId('results-count').textContent).toBe('2 de 120 valores');
  });

  it('dice cuántos quedan fuera por falta de datos, con singular y plural', () => {
    renderView({
      response: makeScreenerResponse(ROWS, { universe: 10, matched: 2, missingData: 3 }),
    });
    expect(
      screen.getByText('3 quedan fuera porque les falta algún dato de estos filtros.'),
    ).toBeTruthy();
    cleanup();

    renderView({
      response: makeScreenerResponse(ROWS, { universe: 10, matched: 2, missingData: 1 }),
    });
    expect(
      screen.getByText('1 queda fuera porque le falta algún dato de estos filtros.'),
    ).toBeTruthy();
  });

  it('sin datos que falten no dice nada de eso', () => {
    renderView();

    expect(screen.queryByText(/quedan fuera|queda fuera/)).toBeNull();
  });

  it('si se recortó, dice que se muestran los 500 primeros', () => {
    renderView({
      response: makeScreenerResponse(ROWS, { truncated: true, matched: 700, universe: 800 }),
    });

    expect(screen.getByText('Se muestran los 500 primeros.')).toBeTruthy();
    expect(screen.getByTestId('results-count').textContent).toBe('700 de 800 valores');
  });

  it('sin recorte no lo dice', () => {
    renderView();

    expect(screen.queryByText(/primeros/)).toBeNull();
  });

  describe('hora de los precios', () => {
    function zone(timeZone: string) {
      const original = Intl.DateTimeFormat.prototype.resolvedOptions;
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
        this: Intl.DateTimeFormat,
      ) {
        return { ...original.call(this), timeZone };
      });
    }

    it('«Precios de las HH:MM del D mmm» en la hora del navegador', () => {
      zone('America/Lima');
      renderView({
        response: makeScreenerResponse(ROWS, { pricesAsOf: '2026-12-09T20:59:00.000Z' }),
      });

      const time = screen.getByText('Precios de las 15:59 del 9 dic');
      expect(time.tagName).toBe('TIME');
      expect(time.getAttribute('datetime')).toBe('2026-12-09T20:59:00.000Z');
    });

    it('el HTML del servidor lleva la hora en UTC, sin diferencias de hidratación', () => {
      zone('America/Lima');
      const html = renderToString(
        viewElement({
          response: makeScreenerResponse(ROWS, { pricesAsOf: '2026-12-09T20:59:00.000Z' }),
        }),
      );

      expect(html).toContain('Precios de las 20:59 del 9 dic');
      expect(html).not.toContain('15:59');
    });

    it('sin hora de precios no dice nada', () => {
      renderView({ response: makeScreenerResponse(ROWS, { pricesAsOf: null }) });

      expect(screen.queryByText(/^Precios de/)).toBeNull();
    });
  });

  it('las filas con precio de una sesión anterior llevan su aviso', () => {
    renderView({
      response: makeScreenerResponse([
        makeRow('OLD', { stale: true, quotedAt: '2026-12-08T20:59:00.000Z' }),
        makeRow('NEW'),
      ]),
    });

    expect(screen.getAllByTestId('stale-price')).toHaveLength(1);
    expect(screen.getByTestId('stale-price').getAttribute('title')).toBe('Precio del 8 dic');
  });
});

describe('estados', () => {
  it('universo vacío: explica cómo añadir valores y no hay tabla', () => {
    renderView({ response: makeScreenerResponse([], { universe: 0, matched: 0 }) });

    expect(screen.getByText('Todavía no hay valores con datos para filtrar')).toBeTruthy();
    expect(screen.getByText(/Añade acciones o ETF a favoritos/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver acciones' }).getAttribute('href')).toBe(
      '/acciones',
    );
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('sin resultados: «Ningún valor cumple estos filtros.» con «Limpiar filtros»', () => {
    renderView({
      search: 'pe_max=1&orden=rsi',
      response: makeScreenerResponse([], { universe: 40, matched: 0 }),
    });

    expect(screen.getByText('Ningún valor cumple estos filtros.')).toBeTruthy();
    expect(screen.getByTestId('results-count').textContent).toBe('0 de 40 valores');
    expect(screen.getByRole('link', { name: 'Limpiar filtros' }).getAttribute('href')).toBe(
      '/screener?orden=rsi',
    );
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('sin resultados porque faltan datos, el resumen lo cuenta', () => {
    renderView({
      search: 'rsi_max=30',
      response: makeScreenerResponse([], { universe: 5, matched: 0, missingData: 5 }),
    });

    expect(
      screen.getByText('5 quedan fuera porque les falta algún dato de estos filtros.'),
    ).toBeTruthy();
  });

  it('API caída: error con «Reintentar», que vuelve a pedir la página; el panel sigue ahí', () => {
    renderView({ response: null });

    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar el filtro');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('form', { name: 'Filtros' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('con datos, enseña la tabla y ningún estado', () => {
    renderView();

    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Ningún valor cumple estos filtros.')).toBeNull();
  });

  it('los valores sin datos salen con «—» en la tabla', () => {
    renderView({ response: makeScreenerResponse([makeEmptyRow('NEW')]) });

    expect(
      within(document.querySelector('tr[data-symbol="NEW"]') as HTMLElement).getAllByText('—'),
    ).toHaveLength(6);
  });

  it('500 filas se pintan sin romper la página', () => {
    const rows: ScreenerRow[] = Array.from({ length: 500 }, (_, index) => makeRow(`S${index}`));
    renderView({
      response: makeScreenerResponse(rows, { truncated: true, matched: 650, universe: 700 }),
    });

    expect(document.querySelectorAll('tbody tr')).toHaveLength(500);
    expect(screen.getByText('Se muestran los 500 primeros.')).toBeTruthy();
  });
});

describe('filtros guardados: lista', () => {
  const saved = [
    makeSaved(1, 'Grandes', 'cap_min=200000'),
    makeSaved(2, 'Técnico barato', 'pe_max=15&orden=rsi&vista=tecnico'),
    makeSaved(3, 'Por defecto', ''),
  ];

  it('«Mis filtros» lista cada filtro como un enlace a sus parámetros, por nombre', () => {
    renderView({ saved });

    const list = within(screen.getByRole('region', { name: /^Mis filtros/ }));
    expect(
      list.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Grandes', '/screener?cap_min=200000'],
      ['Por defecto', '/screener'],
      ['Técnico barato', '/screener?pe_max=15&orden=rsi&vista=tecnico'],
    ]);
    expect(screen.getByRole('heading', { name: /^Mis filtros/ }).textContent).toBe(
      'Mis filtros(3 de 20)',
    );
  });

  it('resalta el filtro cuyos parámetros son iguales a la consulta de la URL, vista y orden incluidos', () => {
    renderView({ saved, search: 'pe_max=15&orden=rsi&vista=tecnico' });

    expect(screen.getByRole('link', { name: 'Técnico barato' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(screen.getByRole('link', { name: 'Grandes' }).hasAttribute('aria-current')).toBe(false);
    expect(screen.getByRole('link', { name: 'Por defecto' }).hasAttribute('aria-current')).toBe(
      false,
    );
  });

  it('con la misma consulta pero otro orden o vista ya no se resalta', () => {
    renderView({ saved, search: 'pe_max=15&orden=rsi' });

    expect(screen.getByRole('link', { name: 'Técnico barato' }).hasAttribute('aria-current')).toBe(
      false,
    );
  });

  it('el filtro por defecto (parámetros vacíos) se resalta con la URL sin parámetros', () => {
    renderView({ saved });

    expect(screen.getByRole('link', { name: 'Por defecto' }).getAttribute('aria-current')).toBe(
      'true',
    );
  });

  it('sin filtros guardados lo explica', () => {
    renderView({ saved: [] });

    expect(screen.getByText(/Todavía no has guardado ningún filtro/)).toBeTruthy();
  });

  it('si la API de filtros guardados falla, la página funciona y la lista ofrece reintentar', async () => {
    getSavedMock.mockResolvedValue([makeSaved(1, 'Grandes', 'cap_min=200000')]);
    renderView({ saved: null });

    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByText('No se pudieron cargar tus filtros guardados.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByRole('link', { name: 'Grandes' })).toBeTruthy();
    expect(screen.queryByText('No se pudieron cargar tus filtros guardados.')).toBeNull();
  });

  it('si el reintento también falla, sigue el aviso y la página funciona', async () => {
    getSavedMock.mockRejectedValue(new ApiError(500));
    renderView({ saved: null });

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(getSavedMock).toHaveBeenCalled());
    expect(await screen.findByText('No se pudieron cargar tus filtros guardados.')).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
  });
});

describe('filtros guardados: guardar', () => {
  const dialog = () => screen.getByRole('dialog', { name: 'Guardar filtro' });
  const nameField = () => within(dialog()).getByLabelText('Nombre') as HTMLInputElement;
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Guardar filtro' }));
  const submit = async () => {
    await act(async () => {
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Guardar' }));
    });
  };

  it('«Guardar filtro» abre un diálogo que pide el nombre y explica qué se guarda', () => {
    renderView();
    open();

    expect(dialog()).toBeTruthy();
    expect(
      within(dialog()).getByText('Se guardan los filtros, la vista y el orden que ves ahora.'),
    ).toBeTruthy();
    expect(nameField().value).toBe('');
    expect(nameField().maxLength).toBe(60);
  });

  it('guarda el nombre con los parámetros de la consulta actual, con vista y orden', async () => {
    createMock.mockResolvedValue(
      makeSaved(9, 'Mi filtro', 'cap_min=200000&orden=rsi&vista=tecnico'),
    );
    renderView({ search: 'cap_min=200000&orden=rsi&vista=tecnico' });
    open();

    fireEvent.change(nameField(), { target: { value: '  Mi filtro  ' } });
    await submit();

    expect(createMock).toHaveBeenCalledWith({
      name: 'Mi filtro',
      params: 'cap_min=200000&orden=rsi&vista=tecnico',
    });
    // El diálogo se cierra, el filtro entra en la lista (resaltado, porque es la consulta de ahora) y se avisa.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('link', { name: 'Mi filtro' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(screen.getByRole('status').textContent).toBe('Filtro «Mi filtro» guardado.');
  });

  it('el filtro por defecto se guarda con los parámetros vacíos', async () => {
    createMock.mockResolvedValue(makeSaved(9, 'Todo', ''));
    renderView();
    open();

    fireEvent.change(nameField(), { target: { value: 'Todo' } });
    await submit();

    expect(createMock).toHaveBeenCalledWith({ name: 'Todo', params: '' });
  });

  it('un nombre vacío no se envía', async () => {
    renderView();
    open();

    await submit();

    expect(createMock).not.toHaveBeenCalled();
    expect(within(dialog()).getByRole('alert').textContent).toBe('Escribe un nombre.');
  });

  it('un nombre repetido (sin distinguir mayúsculas) se rechaza sin llamar a la API', async () => {
    renderView({ saved: [makeSaved(1, 'Grandes')] });
    open();

    fireEvent.change(nameField(), { target: { value: ' grandes ' } });
    await submit();

    expect(createMock).not.toHaveBeenCalled();
    expect(within(dialog()).getByRole('alert').textContent).toBe(
      'Ya tienes un filtro guardado con ese nombre. Elige otro.',
    );
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
  });

  it('si la API responde 409 (otro lo creó antes), cuenta que el nombre está repetido y el diálogo sigue abierto', async () => {
    createMock.mockRejectedValue(new ApiError(409));
    renderView();
    open();

    fireEvent.change(nameField(), { target: { value: 'Nuevo' } });
    await submit();

    expect(within(dialog()).getByRole('alert').textContent).toBe(
      'Ya tienes un filtro guardado con ese nombre. Elige otro.',
    );
    expect(nameField().value).toBe('Nuevo');
  });

  it('con 20 filtros guardados avisa del tope y no deja guardar', async () => {
    const full = Array.from({ length: 20 }, (_, index) =>
      makeSaved(index + 1, `Filtro ${index + 1}`),
    );
    renderView({ saved: full });
    open();

    expect(within(dialog()).getByRole('alert').textContent).toBe(
      'Ya tienes 20 filtros guardados, el máximo. Borra alguno para guardar otro.',
    );
    const save = within(dialog()).getByRole('button', { name: 'Guardar' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(nameField(), { target: { value: 'Uno más' } });
    fireEvent.submit(save.closest('form') as HTMLFormElement);
    expect(createMock).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: /^Mis filtros/ }).textContent).toBe(
      'Mis filtros(20 de 20)',
    );
  });

  it('si la API responde 422 (se llegó al máximo en otra pestaña), lo cuenta como tope', async () => {
    createMock.mockRejectedValue(
      new ApiError(422, {
        statusCode: 422,
        message: 'Has llegado al máximo de 20 filtros guardados',
      }),
    );
    renderView();
    open();

    fireEvent.change(nameField(), { target: { value: 'Uno más' } });
    await submit();

    expect(within(dialog()).getByRole('alert').textContent).toBe(
      'Ya tienes 20 filtros guardados, el máximo. Borra alguno para guardar otro.',
    );
  });

  it('si la API falla sin más (red caída), lo cuenta y no se pierde el nombre', async () => {
    createMock.mockRejectedValue(new ApiError(0, null, { kind: 'network' }));
    renderView();
    open();

    fireEvent.change(nameField(), { target: { value: 'Nuevo' } });
    await submit();

    expect(within(dialog()).getByRole('alert').textContent).toBe(
      'No se pudo guardar el filtro. Inténtalo de nuevo.',
    );
    expect(nameField().value).toBe('Nuevo');
  });

  it('Cancelar cierra el diálogo sin guardar y al volver a abrirlo el campo está vacío', () => {
    renderView();
    open();
    fireEvent.change(nameField(), { target: { value: 'Algo' } });

    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    open();

    expect(nameField().value).toBe('');
    expect(createMock).not.toHaveBeenCalled();
  });
});

describe('filtros guardados: renombrar y borrar', () => {
  const saved = [makeSaved(1, 'Alfa', 'pe_max=10'), makeSaved(2, 'Beta', 'pe_max=20')];

  it('renombrar: el diálogo parte del nombre actual y guarda el nuevo', async () => {
    updateMock.mockResolvedValue(makeSaved(1, 'Omega', 'pe_max=10'));
    renderView({ saved });

    fireEvent.click(screen.getByRole('button', { name: 'Renombrar Alfa' }));
    const dialog = screen.getByRole('dialog', { name: 'Cambiar nombre del filtro' });
    const field = within(dialog).getByLabelText('Nombre') as HTMLInputElement;
    expect(field.value).toBe('Alfa');

    fireEvent.change(field, { target: { value: ' Omega ' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cambiar nombre' }));
    });

    expect(updateMock).toHaveBeenCalledWith(1, { name: 'Omega' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      screen
        .getAllByRole('link')
        .filter((link) => link.closest('li'))
        .map((link) => link.textContent),
    ).toEqual(expect.arrayContaining(['Beta', 'Omega']));
    expect(screen.queryByRole('link', { name: 'Alfa' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Filtro renombrado a «Omega».');
  });

  it('renombrar con el nombre de otro filtro se rechaza; con el mismo nombre solo cierra', async () => {
    renderView({ saved });

    fireEvent.click(screen.getByRole('button', { name: 'Renombrar Alfa' }));
    const dialog = screen.getByRole('dialog', { name: 'Cambiar nombre del filtro' });
    fireEvent.change(within(dialog).getByLabelText('Nombre'), { target: { value: 'BETA' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cambiar nombre' }));
    });
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'Ya tienes un filtro guardado con ese nombre. Elige otro.',
    );
    expect(updateMock).not.toHaveBeenCalled();

    // Volver a su propio nombre no es un duplicado, y no llama a la API.
    fireEvent.change(within(dialog).getByLabelText('Nombre'), { target: { value: 'Alfa' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cambiar nombre' }));
    });
    expect(updateMock).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('si la API falla al renombrar, lo cuenta y el nombre de la lista no cambia', async () => {
    updateMock.mockRejectedValue(new ApiError(404));
    renderView({ saved });

    fireEvent.click(screen.getByRole('button', { name: 'Renombrar Alfa' }));
    const dialog = screen.getByRole('dialog', { name: 'Cambiar nombre del filtro' });
    fireEvent.change(within(dialog).getByLabelText('Nombre'), { target: { value: 'Nuevo' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cambiar nombre' }));
    });

    expect(within(dialog).getByRole('alert').textContent).toBe('Ese filtro ya no existe.');
    expect(screen.getByRole('link', { name: 'Alfa' })).toBeTruthy();
  });

  it('borrar pide confirmación con el diálogo de siempre y borra al confirmar', async () => {
    deleteMock.mockResolvedValue(undefined);
    renderView({ saved });

    fireEvent.click(screen.getByRole('button', { name: 'Borrar Alfa' }));
    const dialog = screen.getByRole('dialog', { name: '¿Borrar el filtro «Alfa»?' });
    expect(within(dialog).getByText('No se puede deshacer.')).toBeTruthy();
    expect(deleteMock).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Borrar filtro' }));
    });

    expect(deleteMock).toHaveBeenCalledWith(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('link', { name: 'Alfa' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Beta' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Filtro «Alfa» borrado.');
  });

  it('cancelar el borrado no llama a la API', () => {
    renderView({ saved });

    fireEvent.click(screen.getByRole('button', { name: 'Borrar Alfa' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));

    expect(deleteMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('link', { name: 'Alfa' })).toBeTruthy();
  });

  it('si la API falla al borrar, el diálogo sigue abierto con el error y el filtro sigue en la lista', async () => {
    deleteMock.mockRejectedValue(new ApiError(500));
    renderView({ saved });

    fireEvent.click(screen.getByRole('button', { name: 'Borrar Alfa' }));
    const dialog = screen.getByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Borrar filtro' }));
    });

    expect(within(dialog).getByRole('alert').textContent).toBe(
      'No se pudo borrar el filtro. Inténtalo de nuevo.',
    );
    expect(screen.getByRole('link', { name: 'Alfa' })).toBeTruthy();
  });
});
