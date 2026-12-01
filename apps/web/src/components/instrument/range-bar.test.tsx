// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RangeBar } from './range-bar';

afterEach(cleanup);

const BASE = {
  low: 100,
  high: 200,
  lowLabel: '100.00',
  highLabel: '200.00',
  label: 'Posición del precio en el rango del día',
  valueLabel: '125.00',
};

describe('RangeBar', () => {
  it('es un meter de ARIA con el mínimo, el máximo, el valor y un texto legible', () => {
    render(<RangeBar {...BASE} value={125} />);

    const meter = screen.getByRole('meter', { name: BASE.label });
    expect(meter.getAttribute('aria-valuemin')).toBe('100');
    expect(meter.getAttribute('aria-valuemax')).toBe('200');
    expect(meter.getAttribute('aria-valuenow')).toBe('125');
    expect(meter.getAttribute('aria-valuetext')).toBe('125.00, al 25 % del rango');
  });

  it('coloca el marcador en su posición y muestra los extremos', () => {
    const { container } = render(<RangeBar {...BASE} value={125} />);

    const marker = container.querySelector<HTMLElement>('[data-position]');
    expect(marker?.style.left).toBe('25%');
    expect(screen.getByText('100.00')).toBeTruthy();
    expect(screen.getByText('200.00')).toBeTruthy();
  });

  it('un valor fuera del rango se queda en el extremo', () => {
    const above = render(<RangeBar {...BASE} value={250} />);
    expect(above.container.querySelector<HTMLElement>('[data-position]')?.style.left).toBe('100%');
    above.unmount();

    const below = render(<RangeBar {...BASE} value={10} />);
    expect(below.container.querySelector<HTMLElement>('[data-position]')?.style.left).toBe('0%');
  });

  it('sin valor no dibuja marcador ni meter', () => {
    const { container } = render(<RangeBar {...BASE} value={null} />);

    expect(container.querySelector('[data-position]')).toBeNull();
    expect(screen.queryByRole('meter')).toBeNull();
    expect(screen.getByText('100.00')).toBeTruthy();
  });
});
