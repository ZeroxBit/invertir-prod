// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Sparkline } from './sparkline';

afterEach(cleanup);

function paths(container: HTMLElement): SVGPathElement[] {
  return [...container.querySelectorAll('path')];
}

describe('Sparkline', () => {
  it('dibuja la línea en verde si la serie sube', () => {
    const { container } = render(<Sparkline values={[10, 12, 15]} />);

    expect((container.firstElementChild as HTMLElement).className).toContain('text-positive');
    expect(paths(container)).toHaveLength(1);
    expect(paths(container)[0]?.getAttribute('d')).toMatch(/^M/);
  });

  it('la dibuja en rojo si la serie baja y en gris si queda igual', () => {
    const down = render(<Sparkline values={[15, 12, 10]} />);
    expect((down.container.firstElementChild as HTMLElement).className).toContain('text-negative');
    down.unmount();

    const flat = render(<Sparkline values={[10, 11, 10]} />);
    expect((flat.container.firstElementChild as HTMLElement).className).toContain(
      'text-muted-foreground',
    );
  });

  it('la raíz es relative: ancla el resumen sr-only para que no escape de un contenedor con scroll', () => {
    const { container } = render(<Sparkline values={[1, 2]} />);

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('relative');
    expect(root.querySelector('.sr-only')).not.toBeNull();
  });

  it('permite forzar la tendencia', () => {
    const { container } = render(<Sparkline values={[10, 12]} trend="down" />);

    expect((container.firstElementChild as HTMLElement).className).toContain('text-negative');
  });

  it('el dibujo es decorativo y el resumen va oculto, para lectores de pantalla', () => {
    const { container } = render(<Sparkline values={[100, 110.5]} />);

    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.sr-only')?.textContent).toBe(
      'Últimas 2 sesiones: de 100 a 110.5',
    );
  });

  it('usa el resumen que se le da', () => {
    const { container } = render(<Sparkline values={[1, 2]} summary="Sube un 100 % en el mes" />);

    expect(container.querySelector('.sr-only')?.textContent).toBe('Sube un 100 % en el mes');
  });

  it('rellena el área si se pide', () => {
    const { container } = render(<Sparkline values={[1, 2, 3]} area />);

    expect(paths(container)).toHaveLength(2);
  });

  it('sin datos suficientes dibuja una línea discontinua y lo dice en el resumen', () => {
    const { container } = render(<Sparkline values={[5]} />);

    expect(paths(container)).toHaveLength(0);
    expect(container.querySelector('line')).not.toBeNull();
    expect(container.querySelector('.sr-only')?.textContent).toBe('Sin datos suficientes');
  });

  it('se adapta al tamaño que se le da con clases', () => {
    const { container } = render(<Sparkline values={[1, 2]} className="h-8 w-24" />);

    expect((container.firstElementChild as HTMLElement).className).toContain('h-8 w-24');
    expect(container.querySelector('svg')?.getAttribute('preserveAspectRatio')).toBe('none');
  });
});
