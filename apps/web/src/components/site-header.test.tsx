// @vitest-environment jsdom
import type { InstrumentSummary } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationsProvider } from '@/lib/alerts/provider';
import { makeHarness, note } from './notifications/test-helpers';
import { SiteHeader } from './site-header';

const pathname = vi.hoisted(() => ({ current: '/' }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => pathname.current,
  useRouter: () => router,
}));

const searchInstruments = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchInstruments,
}));

const AAPL = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
} satisfies InstrumentSummary;

beforeEach(() => {
  vi.useFakeTimers();
  pathname.current = '/';
  router.push.mockReset();
  searchInstruments.mockReset();
  searchInstruments.mockResolvedValue({ results: [AAPL] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function searchButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Buscar' });
}

function menuButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Menú de navegación' });
}

function panel(): HTMLElement | null {
  return document.getElementById('panel-busqueda');
}

function panelInput(): HTMLInputElement {
  const field = panel()?.querySelector('input');
  if (!field) throw new Error('El panel de búsqueda no está abierto');
  return field;
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Escribe en el campo del panel y deja listos los resultados. */
async function searchInPanel(text: string) {
  fireEvent.change(panelInput(), { target: { value: text } });
  await advance(200);
}

describe('SiteHeader: buscador', () => {
  it('lleva el campo de búsqueda de escritorio entre la navegación y el tema', () => {
    render(<SiteHeader />);

    const field = screen.getByRole('combobox', { name: 'Buscar instrumentos' });
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    const theme = screen.getByRole('group', { name: 'Tema de color' });
    expect(nav.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(field.compareDocumentPosition(theme) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('muestra el campo solo desde 1024 px y el botón de lupa por debajo', () => {
    render(<SiteHeader />);

    const field = screen.getByRole('combobox', { name: 'Buscar instrumentos' });
    expect(field.closest('.hidden')?.className).toContain('lg:block');
    expect(searchButton().className).toContain('lg:hidden');
  });

  it('el botón de lupa es un botón con nombre "Buscar" y el panel empieza cerrado', () => {
    render(<SiteHeader />);

    expect(searchButton().getAttribute('aria-expanded')).toBe('false');
    expect(searchButton().hasAttribute('aria-controls')).toBe(false);
    expect(searchButton().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(panel()).toBeNull();
  });
});

describe('SiteHeader: panel de búsqueda móvil', () => {
  it('se abre con el botón, enfoca el campo y enlaza aria-controls con el panel', () => {
    render(<SiteHeader />);

    fireEvent.click(searchButton());

    expect(panel()).not.toBeNull();
    expect(searchButton().getAttribute('aria-expanded')).toBe('true');
    expect(searchButton().getAttribute('aria-controls')).toBe('panel-busqueda');
    expect(document.activeElement).toBe(panelInput());
    expect(panelInput().getAttribute('role')).toBe('combobox');
  });

  it('ocupa todo el ancho bajo la cabecera y solo se ve por debajo de 1024 px', () => {
    render(<SiteHeader />);

    fireEvent.click(searchButton());

    const classes = panel()?.className ?? '';
    expect(classes).toContain('absolute');
    expect(classes).toContain('inset-x-0');
    expect(classes).toContain('top-full');
    expect(classes).toContain('lg:hidden');
  });

  it('se cierra con el botón', () => {
    render(<SiteHeader />);
    fireEvent.click(searchButton());

    fireEvent.click(searchButton());

    expect(panel()).toBeNull();
    expect(searchButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('Escape lo cierra y devuelve el foco al botón', () => {
    render(<SiteHeader />);
    fireEvent.click(searchButton());
    expect(document.activeElement).toBe(panelInput());

    fireEvent.keyDown(panelInput(), { key: 'Escape' });

    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(searchButton());
    expect(searchButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('Escape primero cierra la lista, luego limpia el campo y por fin cierra el panel', async () => {
    render(<SiteHeader />);
    fireEvent.click(searchButton());
    await searchInPanel('aapl');
    expect(within(panel()!).getAllByRole('option')).toHaveLength(1);

    fireEvent.keyDown(panelInput(), { key: 'Escape' });
    expect(panel()).not.toBeNull();
    expect(within(panel()!).queryAllByRole('option')).toHaveLength(0);
    expect(panelInput().value).toBe('aapl');

    fireEvent.keyDown(panelInput(), { key: 'Escape' });
    expect(panel()).not.toBeNull();
    expect(panelInput().value).toBe('');

    fireEvent.keyDown(panelInput(), { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(searchButton());
  });

  it('Escape también cierra el panel si el foco está en el botón', () => {
    render(<SiteHeader />);
    fireEvent.click(searchButton());
    act(() => searchButton().focus());

    fireEvent.keyDown(searchButton(), { key: 'Escape' });

    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(searchButton());
  });

  it('elegir un resultado navega a su ficha y cierra el panel', async () => {
    render(<SiteHeader />);
    fireEvent.click(searchButton());
    await searchInPanel('aapl');

    fireEvent.click(within(panel()!).getByRole('option'));

    expect(router.push).toHaveBeenCalledWith('/instrumento/AAPL');
    expect(panel()).toBeNull();
    expect(searchButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('Enter en el panel abre el primer resultado y lo cierra', async () => {
    render(<SiteHeader />);
    fireEvent.click(searchButton());
    await searchInPanel('aapl');

    fireEvent.keyDown(panelInput(), { key: 'Enter' });

    expect(router.push).toHaveBeenCalledWith('/instrumento/AAPL');
    expect(panel()).toBeNull();
  });

  it('se cierra al cambiar de ruta', () => {
    const { rerender } = render(<SiteHeader />);
    fireEvent.click(searchButton());
    expect(panel()).not.toBeNull();

    pathname.current = '/acciones';
    rerender(<SiteHeader />);

    expect(panel()).toBeNull();
  });

  it('abrirlo cierra el menú móvil y abrir el menú cierra el panel', () => {
    render(<SiteHeader />);
    fireEvent.click(menuButton());
    expect(menuButton().getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(searchButton());
    expect(menuButton().getAttribute('aria-expanded')).toBe('false');
    expect(panel()).not.toBeNull();

    fireEvent.click(menuButton());
    expect(menuButton().getAttribute('aria-expanded')).toBe('true');
    expect(panel()).toBeNull();
  });

  it('el atajo "/" abre el panel cuando el campo de escritorio está oculto', () => {
    render(<SiteHeader />);
    const desktopField = screen.getByRole('combobox', { name: 'Buscar instrumentos' });
    // En un navegador, `focus()` no hace nada en un elemento con display: none.
    vi.spyOn(desktopField, 'focus').mockImplementation(() => {});

    fireEvent.keyDown(document.body, { key: '/' });

    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(panelInput());
  });

  it('el atajo "/" enfoca el campo de escritorio cuando es visible, sin abrir el panel', () => {
    render(<SiteHeader />);

    fireEvent.keyDown(document.body, { key: '/' });

    expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Buscar instrumentos' }),
    );
    expect(panel()).toBeNull();
  });

  it('con el panel abierto hay un solo campo con atajos (el de escritorio)', () => {
    render(<SiteHeader />);
    fireEvent.click(searchButton());

    const [desktop, mobile] = screen.getAllByRole('combobox');
    expect(desktop?.getAttribute('aria-keyshortcuts')).toBeTruthy();
    expect(mobile?.hasAttribute('aria-keyshortcuts')).toBe(false);
  });
});

describe('SiteHeader: menú móvil (sin cambios de comportamiento)', () => {
  it('el menú empieza cerrado, se abre y se cierra con su botón', () => {
    render(<SiteHeader />);
    const menu = document.getElementById('menu-movil');

    expect(menu?.hidden).toBe(true);
    expect(menuButton().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(menuButton());
    expect(menu?.hidden).toBe(false);
    expect(menuButton().getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(menuButton());
    expect(menu?.hidden).toBe(true);
  });

  it('Escape cierra el menú y devuelve el foco a su botón', () => {
    render(<SiteHeader />);
    fireEvent.click(menuButton());
    const menu = document.getElementById('menu-movil');
    const link = within(menu!).getByRole('link', { name: 'Acciones' });
    act(() => link.focus());

    fireEvent.keyDown(link, { key: 'Escape' });

    expect(menu?.hidden).toBe(true);
    expect(document.activeElement).toBe(menuButton());
  });

  it('Escape en el campo de escritorio, sin nada que cerrar, no afecta al menú', () => {
    render(<SiteHeader />);
    const field = screen.getByRole('combobox', { name: 'Buscar instrumentos' });

    fireEvent.keyDown(field, { key: 'Escape' });

    expect(document.getElementById('menu-movil')?.hidden).toBe(true);
    expect(panel()).toBeNull();
  });

  it('el menú se cierra al cambiar de ruta y marca la sección activa', () => {
    pathname.current = '/screener';
    const { rerender } = render(<SiteHeader />);
    fireEvent.click(menuButton());
    const menu = document.getElementById('menu-movil');
    expect(within(menu!).getByRole('link', { name: 'Screener' }).getAttribute('aria-current')).toBe(
      'page',
    );

    pathname.current = '/noticias';
    rerender(<SiteHeader />);

    expect(menu?.hidden).toBe(true);
  });

  it('conserva el logo, la navegación y el conmutador de tema', () => {
    render(<SiteHeader />);

    expect(screen.getByRole('link', { name: 'Invertir Pro, ir a la portada' })).toBeTruthy();
    expect(screen.getAllByRole('navigation', { name: 'Principal' })).toHaveLength(1);
    expect(screen.getByRole('group', { name: 'Tema de color' })).toBeTruthy();
  });
});

describe('SiteHeader: insignia de precios simulados', () => {
  it('sin insignia no añade nada junto al logotipo', () => {
    render(<SiteHeader />);

    expect(screen.queryByTestId('badge')).toBeNull();
  });

  it('pinta la insignia junto al logotipo, en el mismo bloque, y es visible también en el móvil', () => {
    render(<SiteHeader marketBadge={<span data-testid="badge">Precios simulados</span>} />);

    const badge = screen.getByTestId('badge');
    const logo = screen.getByRole('link', { name: 'Invertir Pro, ir a la portada' });
    expect(badge.parentElement).toBe(logo.parentElement);
    // Sin `hidden`: no se oculta en el móvil. Con siete secciones no cabe junto al logotipo: va
    // siempre debajo (columna).
    expect(badge.closest('.hidden')).toBeNull();
    expect(logo.parentElement?.className).toContain('flex-col');
    expect(logo.parentElement?.className).not.toContain('flex-row');
    expect(logo.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('la insignia queda antes de la navegación y de los botones', () => {
    render(<SiteHeader marketBadge={<span data-testid="badge" />} />);

    const badge = screen.getByTestId('badge');
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    expect(badge.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('SiteHeader: Portafolio, Alertas y campana de avisos', () => {
  it('la navegación de escritorio y el menú móvil enlazan a /portafolio y /alertas', () => {
    render(<SiteHeader />);

    const desktop = screen.getAllByRole('navigation', { name: 'Principal' })[0]!;
    expect(within(desktop).getByRole('link', { name: 'Portafolio' }).getAttribute('href')).toBe(
      '/portafolio',
    );
    expect(within(desktop).getByRole('link', { name: 'Alertas' }).getAttribute('href')).toBe(
      '/alertas',
    );

    fireEvent.click(menuButton());
    const menu = document.getElementById('menu-movil')!;
    expect(within(menu).getByRole('link', { name: 'Portafolio' }).getAttribute('href')).toBe(
      '/portafolio',
    );
    expect(within(menu).getByRole('link', { name: 'Alertas' }).getAttribute('href')).toBe(
      '/alertas',
    );
  });

  it('marca Alertas como sección activa en /alertas y cierra el menú al elegirla', () => {
    pathname.current = '/alertas';
    render(<SiteHeader />);
    fireEvent.click(menuButton());
    const menu = document.getElementById('menu-movil')!;
    const link = within(menu).getByRole('link', { name: 'Alertas' });

    expect(link.getAttribute('aria-current')).toBe('page');
    fireEvent.click(link);
    expect(menu.hidden).toBe(true);
  });

  it('con siete secciones, la navegación en línea solo aparece desde 1280 px y por debajo hay menú', () => {
    render(<SiteHeader />);

    const desktop = screen.getAllByRole('navigation', { name: 'Principal' })[0]!;
    expect(desktop.className).toContain('hidden');
    expect(desktop.className).toContain('xl:block');
    expect(menuButton().className).toContain('xl:hidden');
    expect(document.getElementById('menu-movil')?.className).toContain('xl:hidden');
  });

  it('el tema vive en la cabecera desde 640 px y, por debajo, dentro del menú (la cabecera no se desborda a 375 px)', () => {
    render(<SiteHeader />);
    const header = screen.getByRole('group', { name: 'Tema de color' });
    expect(header.parentElement?.className).toContain('hidden');
    expect(header.parentElement?.className).toContain('sm:block');

    fireEvent.click(menuButton());

    const menu = document.getElementById('menu-movil')!;
    const inMenu = within(menu).getByRole('group', { name: 'Tema de color' });
    expect(inMenu.parentElement?.className).toContain('sm:hidden');
  });

  it('sin proveedor de avisos no hay campana (la cabecera sigue igual)', () => {
    render(<SiteHeader />);

    expect(screen.queryByRole('button', { name: /^Avisos de alertas/ })).toBeNull();
  });

  it('con proveedor, la campana va entre el tema y el botón del menú, con su contador', async () => {
    const harness = makeHarness([note(1), note(2)]);
    render(
      <NotificationsProvider store={harness.store} browser={harness.browser}>
        <SiteHeader />
      </NotificationsProvider>,
    );
    await act(async () => {
      await harness.store.refetch();
    });

    const bell = screen.getByRole('button', { name: 'Avisos de alertas, 2 sin leer' });
    const theme = screen.getByRole('group', { name: 'Tema de color' });
    expect(theme.compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      bell.compareDocumentPosition(menuButton()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('la cabecera sigue funcionando si la API de avisos no responde', async () => {
    const harness = makeHarness();
    harness.list.mockRejectedValue(new Error('caída'));
    render(
      <NotificationsProvider store={harness.store} browser={harness.browser}>
        <SiteHeader />
      </NotificationsProvider>,
    );
    await act(async () => {
      await harness.store.refetch();
    });

    expect(screen.getByRole('button', { name: 'Avisos de alertas' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Invertir Pro, ir a la portada' })).toBeTruthy();
    fireEvent.click(menuButton());
    expect(document.getElementById('menu-movil')?.hidden).toBe(false);
  });
});
