// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompareLegend, type CompareChip, type CompareLegendProps } from './compare-legend';

afterEach(cleanup);

const chip = (over: Partial<CompareChip> = {}): CompareChip => ({
  symbol: 'MSFT',
  name: 'Microsoft Corporation',
  status: 'ready',
  percent: 12.345,
  color: '#7c3aed',
  ...over,
});

function setup(chips: CompareChip[], over: Partial<CompareLegendProps> = {}) {
  const onRemove = vi.fn();
  render(
    <CompareLegend
      main={{ symbol: 'AAPL', percent: -2.5, color: 'var(--accent)' }}
      chips={chips}
      onRemove={onRemove}
      {...over}
    />,
  );
  return onRemove;
}

const item = (symbol: string) =>
  document.querySelector(`[data-compare="${symbol}"]`) as HTMLElement;

describe('CompareLegend', () => {
  it('muestra el principal y cada comparado con su nombre y su % (con signo)', () => {
    setup([chip(), chip({ symbol: 'SPY', name: 'SPDR S&P 500', percent: -1.2, color: '#b45309' })]);

    expect(
      within(screen.getByRole('list', { name: 'Símbolos comparados' })).getAllByRole('listitem'),
    ).toHaveLength(3);
    expect(item('AAPL').textContent).toContain('principal');
    expect(item('AAPL').textContent).toContain('-2.50%');
    expect(item('MSFT').textContent).toContain('Microsoft Corporation');
    expect(item('MSFT').textContent).toContain('+12.35%');
    expect(item('SPY').textContent).toContain('-1.20%');
  });

  it('el % sube en verde, baja en rojo y sin dato es un guion', () => {
    setup([
      chip({ percent: 5 }),
      chip({ symbol: 'SPY', percent: -5 }),
      chip({ symbol: 'QQQ', percent: null }),
    ]);

    expect(item('MSFT').querySelector('[data-trend]')?.getAttribute('data-trend')).toBe('up');
    expect(item('SPY').querySelector('[data-trend]')?.getAttribute('data-trend')).toBe('down');
    expect(item('QQQ').textContent).toContain('—');
  });

  it('cada chip lleva el color de su serie', () => {
    setup([chip()]);

    expect(item('MSFT').querySelector<HTMLElement>('[data-color]')?.dataset.color).toBe('#7c3aed');
  });

  it('un comparado sin intradía dice "Solo velas diarias" en lugar del %', () => {
    setup([chip({ symbol: 'CSPX.L', status: 'daily-only', percent: null, color: undefined })]);

    expect(item('CSPX.L').textContent).toContain('Solo velas diarias');
    expect(item('CSPX.L').textContent).not.toContain('%');
  });

  it.each([
    ['no-data', 'Sin datos'],
    ['error', 'No se pudo cargar'],
    ['loading', 'Cargando…'],
  ] as const)('el estado %s dice "%s"', (status, text) => {
    setup([chip({ symbol: 'AMD', status, percent: null })]);

    expect(item('AMD').textContent).toContain(text);
  });

  it('el botón de quitar tiene nombre accesible y llama a onRemove con el símbolo', () => {
    const onRemove = setup([chip(), chip({ symbol: 'SPY' })]);

    fireEvent.click(screen.getByRole('button', { name: 'Quitar SPY de la comparación' }));

    expect(onRemove).toHaveBeenCalledWith('SPY');
  });

  it('el principal no se puede quitar', () => {
    setup([chip()]);

    expect(within(item('AAPL')).queryByRole('button')).toBeNull();
  });
});
