// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SortableTh } from './sortable-th';

afterEach(cleanup);

/** Una cabecera dentro de una tabla, para que el rol sea el de una cabecera de columna. */
function inTable(header: React.ReactNode) {
  return render(
    <table>
      <thead>
        <tr>{header}</tr>
      </thead>
    </table>,
  );
}

describe('SortableTh como botón', () => {
  it('es un botón que llama a onSort', () => {
    const onSort = vi.fn();
    inTable(
      <SortableTh active={false} onSort={onSort}>
        Valor
      </SortableTh>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Valor' }));

    expect(onSort).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('sin ordenar no lleva aria-sort ni flecha', () => {
    inTable(
      <SortableTh active={false} onSort={() => {}}>
        Valor
      </SortableTh>,
    );

    const header = screen.getByRole('columnheader', { name: 'Valor' });
    expect(header.hasAttribute('aria-sort')).toBe(false);
    expect(header.textContent).toBe('Valor');
  });

  it.each([
    ['asc', 'ascending', '▲'],
    ['desc', 'descending', '▼'],
  ] as const)(
    'ordenada %s: aria-sort="%s" y la flecha decorativa',
    (direction, ariaSort, arrow) => {
      inTable(
        <SortableTh active direction={direction} onSort={() => {}}>
          Valor
        </SortableTh>,
      );

      const header = screen.getByRole('columnheader', { name: 'Valor' });
      expect(header.getAttribute('aria-sort')).toBe(ariaSort);
      expect(header.textContent).toBe(`Valor${arrow}`);
      expect(header.querySelector('[aria-hidden="true"]')?.textContent).toBe(arrow);
    },
  );

  it('las cifras se alinean a la derecha y el texto a la izquierda', () => {
    inTable(
      <>
        <SortableTh active={false} onSort={() => {}}>
          Cifras
        </SortableTh>
        <SortableTh numeric={false} active={false} onSort={() => {}}>
          Texto
        </SortableTh>
      </>,
    );

    expect(screen.getByRole('columnheader', { name: 'Cifras' }).className).toContain('text-right');
    expect(screen.getByRole('columnheader', { name: 'Texto' }).className).toContain('text-left');
  });
});

describe('SortableTh como enlace', () => {
  it('es un enlace a la dirección dada, con el mismo aria-sort', () => {
    inTable(
      <SortableTh active direction="desc" href="/screener?orden=rsi">
        RSI
      </SortableTh>,
    );

    const link = screen.getByRole('link', { name: 'RSI' });
    expect(link.getAttribute('href')).toBe('/screener?orden=rsi');
    expect(screen.getByRole('columnheader', { name: 'RSI' }).getAttribute('aria-sort')).toBe(
      'descending',
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});
