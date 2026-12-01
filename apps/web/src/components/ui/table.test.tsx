// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TBody, THead, Table, Td, Th, Tr } from './table';

afterEach(cleanup);

function renderTable() {
  return render(
    <Table caption="Cotizaciones">
      <THead>
        <Tr>
          <Th>Símbolo</Th>
          <Th numeric>Precio</Th>
        </Tr>
      </THead>
      <TBody>
        <Tr hoverable>
          <Td>AAPL</Td>
          <Td numeric>192.50</Td>
        </Tr>
      </TBody>
    </Table>,
  );
}

describe('Table', () => {
  it('es una tabla accesible con título oculto y cabeceras de columna', () => {
    renderTable();

    expect(screen.getByRole('table', { name: 'Cotizaciones' })).toBeTruthy();
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(screen.getByText('Símbolo').getAttribute('scope')).toBe('col');
    expect(screen.getByText('Cotizaciones').className).toContain('sr-only');
  });

  it('alinea a la derecha las cifras, con dígitos tabulares', () => {
    renderTable();

    const number = screen.getByText('192.50');
    expect(number.className).toContain('tabular');
    expect(number.className).toContain('text-right');
    expect(screen.getByText('Precio').className).toContain('text-right');
    expect(screen.getByText('AAPL').className).not.toContain('text-right');
    expect(screen.getByText('Símbolo').className).toContain('text-left');
  });

  it('va dentro de un contenedor con desplazamiento horizontal', () => {
    const { container } = renderTable();

    expect((container.firstElementChild as HTMLElement).className).toContain('overflow-x-auto');
  });

  it('el contenedor con scroll es relative: los textos sr-only (absolutos) quedan dentro de la tabla', () => {
    const { container } = renderTable();

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toContain('relative');
    expect(screen.getByRole('table').parentElement).toBe(wrapper);
  });

  it('wrapperClassName se suma a las clases del contenedor sin quitarle relative', () => {
    const { container } = render(
      <Table wrapperClassName="max-h-40">
        <TBody>
          <Tr>
            <Td>x</Td>
          </Tr>
        </TBody>
      </Table>,
    );

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toContain('max-h-40');
    expect(wrapper.className).toContain('relative');
    expect(wrapper.className).toContain('overflow-x-auto');
  });

  it('resalta las filas que lo piden', () => {
    renderTable();

    expect(screen.getByText('AAPL').closest('tr')?.className).toContain('hover:bg-surface-muted');
  });
});
