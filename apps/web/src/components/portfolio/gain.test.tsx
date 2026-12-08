// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Gain } from './gain';

afterEach(cleanup);

const NBSP = ' ';

describe('Gain', () => {
  it('una ganancia lleva signo +, flecha y texto "Sube", no solo color', () => {
    const { container } = render(<Gain value={25} percent={0.0141} currency="USD" />);
    const root = container.firstElementChild!;
    expect(root.getAttribute('data-trend')).toBe('up');
    expect(root.textContent).toContain(`+USD${NBSP}25.00 (+1.41%)`);
    expect(root.textContent).toContain('Sube');
    expect(root.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('una pérdida lleva signo -, flecha hacia abajo y texto "Baja"', () => {
    const { container } = render(<Gain value={-5} percent={-0.006} currency="USD" />);
    const root = container.firstElementChild!;
    expect(root.getAttribute('data-trend')).toBe('down');
    expect(root.textContent).toContain(`-USD${NBSP}5.00 (-0.60%)`);
    expect(root.textContent).toContain('Baja');
  });

  it('el cero no lleva signo y es neutro', () => {
    const { container } = render(<Gain value={0} percent={0} currency="USD" />);
    expect(container.firstElementChild!.getAttribute('data-trend')).toBe('flat');
    expect(container.textContent).toContain(`USD${NBSP}0.00 (0.00%)`);
  });

  it('sin dato escribe "Sin dato", nunca un cero', () => {
    const { container } = render(<Gain value={null} percent={null} currency="USD" />);
    expect(container.textContent).toBe('Sin dato');
    expect(container.textContent).not.toContain('0');
  });

  it('con show="percent" solo escribe el porcentaje, y sin él es "Sin dato"', () => {
    const { container, rerender } = render(
      <Gain value={10} percent={0.2} currency="USD" show="percent" />,
    );
    expect(container.textContent).toContain('+20.00%');
    expect(container.textContent).not.toContain('USD');
    rerender(<Gain value={10} percent={null} currency="USD" show="percent" />);
    expect(container.textContent).toBe('Sin dato');
  });

  it('con stack pone el porcentaje debajo del importe, sin cambiar el texto', () => {
    const { container } = render(
      <Gain value={-124063.59} percent={-0.1036} currency="MXN" stack />,
    );
    const root = container.firstElementChild!;
    expect(root.textContent).toBe(`Baja: -MXN${NBSP}124,063.59 (-10.36%)`);
    const lines = root.querySelectorAll('.flex-col > span');
    expect(lines).toHaveLength(2);
    expect(lines[0]?.textContent).toBe(`-MXN${NBSP}124,063.59`);
    expect(lines[1]?.textContent).toBe('(-10.36%)');
    // Cada línea es indivisible y el porcentaje, más pequeño.
    expect(lines[0]?.className).toContain('whitespace-nowrap');
    expect(lines[1]?.className).toContain('text-xs');
    expect(root.querySelector('.flex-col')?.className).toContain('items-end');
  });

  it('con show="amount" no escribe el porcentaje', () => {
    const { container } = render(<Gain value={10} percent={0.2} currency="USD" show="amount" />);
    expect(container.textContent).not.toContain('%');
  });

  it('con importe pero sin porcentaje escribe solo el importe', () => {
    const { container } = render(<Gain value={10} percent={null} currency="USD" />);
    expect(container.textContent).toBe(`Sube: +USD${NBSP}10.00`);
  });

  it('importe y porcentaje son dos partes indivisibles, con el mismo texto con o sin wrap', () => {
    const plain = render(<Gain value={11984.95} percent={0.2672} currency="MXN" />);
    const plainRoot = plain.container.firstElementChild!;
    expect(plainRoot.textContent).toContain(`+MXN${NBSP}11,984.95 (+26.72%)`);
    expect(plainRoot.className).toContain('whitespace-nowrap');
    cleanup();

    const wrapped = render(<Gain value={11984.95} percent={0.2672} currency="MXN" wrap />);
    const root = wrapped.container.firstElementChild!;
    expect(root.textContent).toContain(`+MXN${NBSP}11,984.95 (+26.72%)`);
    // Sin `whitespace-nowrap` global y con las dos partes en un contenedor que puede partir línea.
    expect(root.className).not.toContain('whitespace-nowrap');
    const parts = [...root.querySelectorAll('.whitespace-nowrap')].map((part) => part.textContent);
    expect(parts).toEqual([`+MXN${NBSP}11,984.95`, '(+26.72%)']);
    expect(parts[0] && root.querySelector('.flex-wrap')).toBeTruthy();
  });
});
