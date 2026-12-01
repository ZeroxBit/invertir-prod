// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ChartLegend, type ChartLegendProps } from './chart-legend';
import type { LegendData } from './lib/legend';
import { utc } from './lib/test-helpers';

afterEach(cleanup);

const LEGEND: LegendData = {
  time: utc(2026, 12, 1, 14, 30),
  open: 100,
  high: 103,
  low: 99,
  close: 102,
  volume: 1_250_000,
  change: 1.5,
  changePercent: 1.49,
};

const BASE: ChartLegendProps = {
  legend: LEGEND,
  interval: '5m',
  symbol: 'AAPL',
  currency: 'USD',
  type: 'stock',
  showVolume: true,
  timeZone: 'America/Mexico_City',
};

const text = (container: HTMLElement) => (container.textContent ?? '').replaceAll(' ', ' ');

describe('ChartLegend', () => {
  it('muestra la fecha en la zona indicada, O/H/L/C con formatPrice, el volumen y el cambio', () => {
    const { container } = render(<ChartLegend {...BASE} />);

    expect(text(container)).toContain('1 dic 2026, 08:30 GMT-6');
    expect(text(container)).toContain('Apertura' + 'USD 100.00');
    expect(text(container)).toContain('Máx.' + 'USD 103.00');
    expect(text(container)).toContain('Mín.' + 'USD 99.00');
    expect(text(container)).toContain('Cierre' + 'USD 102.00');
    expect(text(container)).toContain('Vol.' + '1.3 M');
    expect(text(container)).toContain('+1.50 (+1.49%)');
  });

  it('colorea O/H/L/C según el color de la vela y el cambio según su propio signo', () => {
    const down = { ...LEGEND, open: 103, close: 101, change: 0.5, changePercent: 0.5 };
    const { container } = render(<ChartLegend {...BASE} legend={down} />);

    const closeValue = [...container.querySelectorAll('dd span')].find((span) =>
      span.textContent?.includes('101.00'),
    );
    // Cierre bajo la apertura: rojo, aunque el cambio contra el cierre anterior sea positivo.
    expect(closeValue?.className).toContain('text-negative');
    expect(container.querySelector('[data-trend]')?.getAttribute('data-trend')).toBe('up');
  });

  it('una vela que sube va en verde', () => {
    const { container } = render(<ChartLegend {...BASE} />);

    const closeValue = [...container.querySelectorAll('dd span')].find((span) =>
      span.textContent?.includes('102.00'),
    );
    expect(closeValue?.className).toContain('text-positive');
  });

  it('sin volumen (divisas) omite el volumen', () => {
    const { container } = render(<ChartLegend {...BASE} showVolume={false} />);

    expect(text(container)).not.toContain('Vol.');
  });

  it('las divisas se muestran sin moneda y con 5 decimales', () => {
    const forex = { ...LEGEND, open: 1.08, high: 1.09, low: 1.07, close: 1.0854 };
    const { container } = render(
      <ChartLegend {...BASE} legend={forex} symbol="EUR/USD" type="forex" interval="1d" />,
    );

    expect(text(container)).toContain('Cierre' + '1.08540');
    expect(text(container)).not.toContain('USD');
    // Las velas diarias no llevan hora.
    expect(text(container)).toContain('1 dic 2026');
    expect(text(container)).not.toContain('GMT');
  });

  it('sin datos reserva el espacio y no pinta nada accesible', () => {
    const { container } = render(<ChartLegend {...BASE} legend={null} />);

    expect(container.querySelector('dl')).toBeNull();
    expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    expect(container.firstElementChild?.className).toContain('min-h-');
  });
});
