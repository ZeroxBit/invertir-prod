// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PriceChange } from './price-change';

afterEach(cleanup);

describe('PriceChange', () => {
  it('muestra una subida en verde, con signo y con el texto accesible "Sube"', () => {
    const { container } = render(<PriceChange change={1.234} changePercent={0.66} />);

    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.trend).toBe('up');
    expect(root.className).toContain('text-positive');
    expect(root.textContent).toBe('Sube: +1.23 (+0.66%)');
    expect(screen.getByText('Sube:', { exact: false }).className).toContain('sr-only');
  });

  it('la raíz es relative: ancla el texto sr-only para que no escape de un contenedor con scroll', () => {
    const { container } = render(<PriceChange change={1} changePercent={1} />);

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('relative');
    expect(root.querySelector('.sr-only')).not.toBeNull();
  });

  it('muestra una bajada en rojo con el texto accesible "Baja"', () => {
    const { container } = render(<PriceChange change={-2.5} changePercent={-1.1} />);

    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.trend).toBe('down');
    expect(root.className).toContain('text-negative');
    expect(root.textContent).toBe('Baja: -2.50 (-1.10%)');
  });

  it('muestra "Sin cambios" en gris cuando el cambio es cero', () => {
    const { container } = render(<PriceChange change={0} changePercent={0} />);

    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset.trend).toBe('flat');
    expect(root.className).toContain('text-muted-foreground');
    expect(root.textContent).toBe('Sin cambios: 0.00 (0.00%)');
  });

  it('dibuja una flecha decorativa que se puede quitar', () => {
    const { container, rerender } = render(<PriceChange change={1} changePercent={1} />);
    expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();

    rerender(<PriceChange change={1} changePercent={1} arrow={false} />);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('puede mostrar solo el porcentaje o solo el cambio', () => {
    const { container, rerender } = render(
      <PriceChange change={1.5} changePercent={0.5} show="percent" />,
    );
    expect(container.textContent).toBe('Sube: +0.50%');

    rerender(<PriceChange change={1.5} changePercent={0.5} show="change" />);
    expect(container.textContent).toBe('Sube: +1.50');
  });

  it('toma los decimales del precio de referencia (divisas)', () => {
    const { container } = render(
      <PriceChange change={0.00123} changePercent={0.11} price={1.0842} type="forex" />,
    );

    expect(container.textContent).toBe('Sube: +0.00123 (+0.11%)');
  });

  it('usa el cambio absoluto para la dirección si falta el porcentaje', () => {
    const { container } = render(<PriceChange change={-1} />);

    expect((container.firstElementChild as HTMLElement).dataset.trend).toBe('down');
  });

  it('sin datos muestra rayas, sin flecha ni texto de dirección', () => {
    const { container } = render(<PriceChange change={null} changePercent={null} />);

    expect(container.textContent).toBe('— —');
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('.sr-only')).toBeNull();
  });
});
