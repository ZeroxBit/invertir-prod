// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { paginate } from './lib/history';
import { PaginationNav, pageWindow } from './pagination-nav';

afterEach(cleanup);

const ITEMS = Array.from({ length: 230 }, (_, index) => index);
const hrefFor = (page: number) => `/x?page=${page}`;

describe('pageWindow', () => {
  it('muestra la primera, la última y las 2 vecinas de la actual, con huecos', () => {
    expect(pageWindow(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageWindow(1, 20)).toEqual([1, 2, 3, null, 20]);
    expect(pageWindow(10, 20)).toEqual([1, null, 8, 9, 10, 11, 12, null, 20]);
    expect(pageWindow(20, 20)).toEqual([1, null, 18, 19, 20]);
    expect(pageWindow(4, 20)).toEqual([1, 2, 3, 4, 5, 6, null, 20]);
    expect(pageWindow(1, 1)).toEqual([1]);
  });
});

describe('PaginationNav', () => {
  it('muestra el recuento, los números de página y marca la actual con aria-current', () => {
    render(<PaginationNav page={paginate(ITEMS, 2, 50)} hrefFor={hrefFor} noun="sesiones" />);

    expect(screen.getByText('Mostrando 51–100 de 230 sesiones')).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Paginación' });
    const current = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent)).toEqual(['2']);
    expect(within(nav).getByRole('link', { name: 'Página 5' }).getAttribute('href')).toBe(
      '/x?page=5',
    );
  });

  it('anterior y siguiente apuntan a las páginas vecinas', () => {
    render(<PaginationNav page={paginate(ITEMS, 3, 50)} hrefFor={hrefFor} />);

    expect(screen.getByRole('link', { name: 'Anterior' }).getAttribute('href')).toBe('/x?page=2');
    expect(screen.getByRole('link', { name: 'Siguiente' }).getAttribute('href')).toBe('/x?page=4');
  });

  it('en la primera página "Anterior" no es un enlace, y en la última "Siguiente" tampoco', () => {
    const first = render(<PaginationNav page={paginate(ITEMS, 1, 50)} hrefFor={hrefFor} />);
    expect(screen.queryByRole('link', { name: 'Anterior' })).toBeNull();
    expect(screen.getByText('Anterior').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('link', { name: 'Siguiente' })).toBeTruthy();
    first.unmount();

    render(<PaginationNav page={paginate(ITEMS, 5, 50)} hrefFor={hrefFor} />);
    expect(screen.queryByRole('link', { name: 'Siguiente' })).toBeNull();
    expect(screen.getByText('Siguiente').getAttribute('aria-disabled')).toBe('true');
  });

  it('con una sola página solo muestra el recuento', () => {
    render(<PaginationNav page={paginate(ITEMS.slice(0, 30), 1, 50)} hrefFor={hrefFor} />);

    expect(screen.getByText('Mostrando 1–30 de 30 filas')).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('sin filas lo dice', () => {
    render(<PaginationNav page={paginate([], 1, 50)} hrefFor={hrefFor} noun="semanas" />);

    expect(screen.getByText('Sin semanas')).toBeTruthy();
  });
});
