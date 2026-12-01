// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Card, Section } from './card';

afterEach(cleanup);

describe('Card', () => {
  it('es una superficie con borde y relleno', () => {
    render(<Card data-testid="card">Contenido</Card>);

    const card = screen.getByTestId('card');
    expect(card.className).toContain('bg-surface');
    expect(card.className).toContain('border');
    expect(card.className).toContain('p-4');
  });

  it('cambia la etiqueta y el relleno', () => {
    render(
      <ul>
        <Card as="li" padding="none" data-testid="card">
          Fila
        </Card>
      </ul>,
    );

    const card = screen.getByTestId('card');
    expect(card.tagName).toBe('LI');
    expect(card.className).not.toContain('p-4');
  });
});

describe('Section', () => {
  it('muestra el título como encabezado, la descripción y la acción', () => {
    render(
      <Section
        id="movers"
        title="Los que más suben"
        description="Entre los seguidos"
        action={<a href="/acciones">Ver todo</a>}
      >
        <p>Contenido</p>
      </Section>,
    );

    expect(screen.getByRole('heading', { level: 2, name: 'Los que más suben' })).toBeTruthy();
    expect(screen.getByText('Entre los seguidos')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver todo' })).toBeTruthy();
    expect(screen.getByText('Contenido')).toBeTruthy();
  });

  it('etiqueta la región con su título cuando tiene id', () => {
    render(
      <Section id="movers" title="Movers">
        x
      </Section>,
    );

    expect(screen.getByRole('region', { name: 'Movers' })).toBeTruthy();
  });

  it('admite encabezados h3 y no pinta la acción si no se da', () => {
    const { container } = render(
      <Section title="Subsección" headingLevel="h3">
        x
      </Section>,
    );

    expect(screen.getByRole('heading', { level: 3, name: 'Subsección' })).toBeTruthy();
    expect(container.querySelector('header > div:nth-child(2)')).toBeNull();
  });
});
