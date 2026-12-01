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
