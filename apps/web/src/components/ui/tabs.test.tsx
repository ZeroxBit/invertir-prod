// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tabs, type TabItem } from './tabs';

const pathname = vi.hoisted(() => ({ current: '/instrumento/AAPL' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));

const ITEMS: TabItem[] = [
  { href: '/instrumento/AAPL', label: 'Resumen', exact: true },
  { href: '/instrumento/AAPL/grafico', label: 'Gráfico' },
  { href: '/instrumento/AAPL/historicos', label: 'Datos históricos' },
];

function current(): string[] {
  return screen
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent ?? '');
}

beforeEach(() => {
  pathname.current = '/instrumento/AAPL';
});

afterEach(cleanup);

describe('Tabs', () => {
  it('es una navegación con un enlace por pestaña', () => {
    render(<Tabs items={ITEMS} aria-label="Secciones de AAPL" />);

    expect(screen.getByRole('navigation', { name: 'Secciones de AAPL' })).toBeTruthy();
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/instrumento/AAPL',
      '/instrumento/AAPL/grafico',
      '/instrumento/AAPL/historicos',
    ]);
  });

  it('marca con aria-current="page" solo el resumen en la ruta base (pestaña exacta)', () => {
    render(<Tabs items={ITEMS} aria-label="Secciones" />);

    expect(current()).toEqual(['Resumen']);
  });

  it('marca la pestaña de la ruta actual y no el resumen', () => {
    pathname.current = '/instrumento/AAPL/grafico';
    render(<Tabs items={ITEMS} aria-label="Secciones" />);

    expect(current()).toEqual(['Gráfico']);
  });

  it('marca también la pestaña cuando la ruta tiene subrutas', () => {
    pathname.current = '/instrumento/AAPL/historicos/csv';
    render(<Tabs items={ITEMS} aria-label="Secciones" />);

    expect(current()).toEqual(['Datos históricos']);
  });

  it('permite decidir la pestaña activa con activeHref', () => {
    render(<Tabs items={ITEMS} aria-label="Secciones" activeHref="/instrumento/AAPL/historicos" />);

    expect(current()).toEqual(['Datos históricos']);
  });

  it('no marca ninguna si la ruta no coincide', () => {
    pathname.current = '/otra-cosa';
    render(<Tabs items={ITEMS} aria-label="Secciones" />);

    expect(current()).toEqual([]);
  });
});

describe('Tabs: la pestaña activa a la vista (móvil)', () => {
  /** Simula un `<nav>` de 300 px de ancho con las pestañas de 100 px cada una. */
  function layout(nav: HTMLElement, tabWidth = 100, navWidth = 300) {
    Object.defineProperty(nav, 'clientWidth', { value: navWidth, configurable: true });
    nav.querySelectorAll<HTMLElement>('li a').forEach((link, index) => {
      Object.defineProperty(link, 'offsetLeft', { value: index * tabWidth, configurable: true });
      Object.defineProperty(link, 'offsetWidth', { value: tabWidth, configurable: true });
    });
  }

  const MANY: TabItem[] = Array.from({ length: 8 }, (_, index) => ({
    href: `/x/${index}`,
    label: `Pestaña ${index}`,
  }));

  it('centra la pestaña activa en el área visible de la lista', () => {
    pathname.current = '/x/6';
    const view = render(<Tabs items={MANY} aria-label="Secciones" />);
    const nav = view.container.querySelector('nav') as HTMLElement;
    layout(nav);

    // Se vuelve a calcular al cambiar de ruta.
    pathname.current = '/x/5';
    view.rerender(<Tabs items={MANY} aria-label="Secciones" />);

    // offsetLeft 500 - (300 - 100) / 2 = 400
    expect(nav.scrollLeft).toBe(400);
  });

  it('la lista es el offsetParent de las pestañas (relative) y se desplaza en horizontal', () => {
    const { container } = render(<Tabs items={MANY} aria-label="Secciones" />);

    const nav = container.querySelector('nav') as HTMLElement;
    expect(nav.className).toContain('relative');
    expect(nav.className).toContain('overflow-x-auto');
  });

  it('solo se desplaza en horizontal y sin barra: el eje vertical recorta y el borde va en la lista', () => {
    const { container } = render(<Tabs items={MANY} aria-label="Secciones" />);

    const nav = container.querySelector('nav') as HTMLElement;
    // `overflow-x-auto` solo no basta: `overflow-y` se vuelve `auto` y el `-mb-px` de la pestaña
    // (1 px fuera de la caja) hacía aparecer una barra vertical.
    expect(nav.className).toContain('overflow-y-hidden');
    expect(nav.className).toContain('[scrollbar-width:none]');
    expect(nav.className).toContain('[&::-webkit-scrollbar]:hidden');
    // La pestaña activa se solapa con el borde de la lista (dentro de ella, no del contenedor).
    expect(nav.className).not.toContain('border-b');
    const list = nav.querySelector('ul') as HTMLElement;
    expect(list.className).toContain('border-b');
    expect((nav.querySelector('a') as HTMLElement).className).toContain('-mb-px');
  });

  it('no mueve la lista por debajo de cero (la primera pestaña activa)', () => {
    pathname.current = '/x/0';
    const view = render(<Tabs items={MANY} aria-label="Secciones" />);
    const nav = view.container.querySelector('nav') as HTMLElement;
    layout(nav);
    pathname.current = '/x/1';
    view.rerender(<Tabs items={MANY} aria-label="Secciones" />);
    pathname.current = '/x/0';
    view.rerender(<Tabs items={MANY} aria-label="Secciones" />);

    expect(nav.scrollLeft).toBe(0);
  });

  it('sin pestaña activa no toca el scroll', () => {
    pathname.current = '/otra-cosa';
    const { container } = render(<Tabs items={MANY} aria-label="Secciones" />);

    expect((container.querySelector('nav') as HTMLElement).scrollLeft).toBe(0);
  });
});
