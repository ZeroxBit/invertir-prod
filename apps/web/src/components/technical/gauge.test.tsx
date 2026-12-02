// @vitest-environment jsdom
import { SIGNALS } from '@invertir/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Gauge } from './gauge';
import { makeTally } from './test-fixtures';

afterEach(cleanup);

const needle = (container: HTMLElement) => container.querySelector<SVGGElement>('[data-needle]');

describe('Gauge: aguja', () => {
  it.each([
    [-1, -90],
    [0, 0],
    [1, 90],
    [0.1, 9],
    [0.5, 45],
  ])('con la puntuación %s la aguja gira %s°', (score, angle) => {
    const { container } = render(<Gauge title="Resumen" tally={makeTally({ score })} />);

    expect(needle(container)?.style.transform).toBe(`rotate(${angle}deg)`);
    expect(needle(container)?.getAttribute('data-needle')).toBe(String(angle));
  });

  it('gira desde el centro del semicírculo y se anima salvo con prefers-reduced-motion', () => {
    const { container } = render(<Gauge title="Resumen" tally={makeTally()} />);

    const group = needle(container);
    expect(group?.style.transformOrigin).toBe('100px 100px');
    expect(group?.getAttribute('class')).toContain('transition-transform');
    expect(group?.getAttribute('class')).toContain('motion-reduce:transition-none');
  });

  it('sin datos no dibuja la aguja', () => {
    const { container } = render(<Gauge title="Osciladores" tally={null} />);

    expect(needle(container)).toBeNull();
    expect(screen.getByText('Sin datos suficientes')).toBeTruthy();
  });
});

describe('Gauge: zonas', () => {
  it('dibuja las 5 zonas de venta fuerte a compra fuerte', () => {
    const { container } = render(<Gauge title="Resumen" tally={makeTally()} />);

    const zones = [...container.querySelectorAll('[data-zone]')];
    expect(zones.map((zone) => zone.getAttribute('data-zone'))).toEqual([...SIGNALS]);
  });

  it('compra en verde, venta en rojo y neutral apagado', () => {
    const { container } = render(<Gauge title="Resumen" tally={makeTally()} />);

    const colorOf = (signal: string) =>
      container.querySelector(`[data-zone="${signal}"]`)?.getAttribute('class');
    expect(colorOf('strong_buy')).toContain('stroke-positive');
    expect(colorOf('buy')).toContain('stroke-positive');
    expect(colorOf('sell')).toContain('stroke-negative');
    expect(colorOf('strong_sell')).toContain('stroke-negative');
    expect(colorOf('neutral')).toContain('stroke-muted-foreground');
  });

  it('las zonas "fuertes" son más intensas que las normales', () => {
    const { container } = render(<Gauge title="Resumen" tally={makeTally()} />);

    const opacity = (signal: string) =>
      Number(container.querySelector(`[data-zone="${signal}"]`)?.getAttribute('opacity'));
    expect(opacity('strong_buy')).toBeGreaterThan(opacity('buy'));
    expect(opacity('strong_sell')).toBeGreaterThan(opacity('sell'));
    expect(opacity('neutral')).toBeLessThan(opacity('buy'));
  });

  it('sin datos las zonas quedan atenuadas', () => {
    const { container } = render(<Gauge title="Resumen" tally={null} />);

    const opacities = [...container.querySelectorAll('[data-zone]')].map((zone) =>
      Number(zone.getAttribute('opacity')),
    );
    expect(opacities.every((value) => value <= 0.2)).toBe(true);
  });
});

describe('Gauge: texto', () => {
  it('escribe la señal y el recuento (el color nunca va solo)', () => {
    render(
      <Gauge
        title="Resumen"
        size="lg"
        tally={makeTally({ signal: 'strong_buy', score: 0.62, buy: 12, sell: 2, neutral: 3 })}
      />,
    );

    expect(screen.getByRole('heading', { level: 3, name: 'Resumen' })).toBeTruthy();
    const label = screen.getByText('Compra fuerte', { selector: 'p.font-bold' });
    expect(label.className).toContain('text-positive');
    expect(screen.getByText('12 compras · 2 ventas · 3 neutrales')).toBeTruthy();
  });

  it('cada señal lleva su color de texto', () => {
    const colors = SIGNALS.map((signal) => {
      const { unmount } = render(<Gauge title="x" tally={makeTally({ signal })} />);
      const text = screen.getByText(/^(Compra|Venta|Neutral)/, { selector: 'p' });
      const className = text.className;
      unmount();
      return className;
    });

    expect(colors[0]).toContain('text-negative');
    expect(colors[1]).toContain('text-negative');
    expect(colors[2]).toContain('text-muted-foreground');
    expect(colors[3]).toContain('text-positive');
    expect(colors[4]).toContain('text-positive');
  });

  it('el dibujo lleva un texto accesible completo y el texto visible no se lee dos veces', () => {
    const { container } = render(
      <Gauge
        title="Medias móviles"
        tally={makeTally({ signal: 'sell', score: -0.31, buy: 3, sell: 6, neutral: 2 })}
      />,
    );

    const svg = screen.getByRole('img');
    expect(svg.getAttribute('aria-label')).toBe(
      'Medias móviles: Venta. Puntuación -0.31 en una escala de -1 (venta fuerte) a 1 (compra fuerte). 3 compras · 6 ventas · 2 neutrales.',
    );
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toContain('Venta');
  });

  it('sin datos el texto accesible lo dice', () => {
    render(<Gauge title="Osciladores" tally={null} />);

    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
      'Osciladores: sin datos suficientes.',
    );
  });

  it('el grande muestra los extremos de la escala y el pequeño no', () => {
    const large = render(<Gauge title="Resumen" tally={makeTally()} size="lg" />);
    expect(large.container.textContent).toContain('Venta fuerte');
    expect(large.container.textContent).toContain('Compra fuerte');
    large.unmount();

    const small = render(<Gauge title="Osciladores" tally={makeTally({ signal: 'neutral' })} />);
    expect(small.container.textContent).not.toContain('Venta fuerte');
    expect((small.container.firstElementChild as HTMLElement).dataset.gauge).toBe('sm');
  });
});
