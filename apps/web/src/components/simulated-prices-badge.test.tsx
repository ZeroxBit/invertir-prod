// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SIMULATED_PRICES_EXPLANATION,
  SIMULATED_PRICES_LABEL,
  SimulatedPricesBadge,
} from './simulated-prices-badge';

afterEach(cleanup);

describe('SimulatedPricesBadge', () => {
  it('dice "Precios simulados"', () => {
    render(<SimulatedPricesBadge />);

    expect(SIMULATED_PRICES_LABEL).toBe('Precios simulados');
    expect(screen.getByRole('button', { name: 'Precios simulados' })).toBeTruthy();
  });

  it('la explicación aclara que las cotizaciones y los gráficos de precios son de prueba y los fundamentales reales', () => {
    expect(SIMULATED_PRICES_EXPLANATION).toBe(
      'Las cotizaciones y los gráficos de precios son datos de prueba. Los datos fundamentales son reales.',
    );
  });

  it('la explicación es accesible: tooltip enlazado con aria-describedby y siempre en el DOM', () => {
    render(<SimulatedPricesBadge />);

    const button = screen.getByRole('button', { name: 'Precios simulados' });
    const tooltip = screen.getByRole('tooltip', { hidden: true });
    expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
    expect(tooltip.id).not.toBe('');
    expect(tooltip.textContent).toBe(SIMULATED_PRICES_EXPLANATION);
  });

  it('se puede enfocar con el teclado (es un botón) y no envía formularios', () => {
    render(<SimulatedPricesBadge />);

    const button = screen.getByRole('button', { name: 'Precios simulados' }) as HTMLButtonElement;
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(button.type).toBe('button');
  });

  it('el tooltip se muestra al pasar el ratón o al enfocar (clases de grupo) y está oculto por defecto', () => {
    render(<SimulatedPricesBadge />);

    const tooltip = screen.getByRole('tooltip', { hidden: true });
    expect(tooltip.className).toContain('hidden');
    expect(tooltip.className).toContain('group-hover:block');
    expect(tooltip.className).toContain('group-focus-within:block');
    expect(tooltip.parentElement?.className).toContain('group');
    // Es posicionado respecto a la insignia, no a la página.
    expect(tooltip.parentElement?.className).toContain('relative');
  });

  it('Escape quita el foco (cierra la explicación)', () => {
    render(<SimulatedPricesBadge />);
    const button = screen.getByRole('button', { name: 'Precios simulados' });
    button.focus();

    fireEvent.keyDown(button, { key: 'Escape' });

    expect(document.activeElement).not.toBe(button);
  });

  it('otras teclas no le quitan el foco', () => {
    render(<SimulatedPricesBadge />);
    const button = screen.getByRole('button', { name: 'Precios simulados' });
    button.focus();

    fireEvent.keyDown(button, { key: 'a' });

    expect(document.activeElement).toBe(button);
  });

  it('la alineación "end" abre la explicación hacia la izquierda desde sm; "start", desde el borde izquierdo', () => {
    const { rerender } = render(<SimulatedPricesBadge />);
    expect(screen.getByRole('tooltip', { hidden: true }).className).not.toContain('sm:right-0');

    rerender(<SimulatedPricesBadge align="end" />);
    expect(screen.getByRole('tooltip', { hidden: true }).className).toContain('sm:right-0');
  });

  it('admite clases extra en el contenedor', () => {
    render(<SimulatedPricesBadge className="mt-2" />);

    expect(screen.getByTestId('simulated-prices').className).toContain('mt-2');
  });

  it('cada insignia tiene su propio id de tooltip (en la cabecera y en la ficha a la vez)', () => {
    render(
      <>
        <SimulatedPricesBadge />
        <SimulatedPricesBadge align="end" />
      </>,
    );

    const [first, second] = screen.getAllByRole('tooltip', { hidden: true });
    expect(first?.id).not.toBe(second?.id);
  });
});
