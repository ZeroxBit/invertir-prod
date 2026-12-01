// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeCandle, utc } from '../chart/lib/test-helpers';
import { HistorySummary } from './history-summary';
import { summarizePeriod } from './lib/history';

afterEach(cleanup);

const CANDLES = [
  makeCandle(utc(2026, 11, 26), { open: 98, high: 101, low: 97, close: 100, volume: 1000 }),
  makeCandle(utc(2026, 11, 27), { open: 100, high: 112.5, low: 99, close: 110, volume: 3000 }),
  makeCandle(utc(2026, 11, 30), { open: 110, high: 111, low: 94, close: 98.98, volume: 2000 }),
];

const item = (label: string) =>
  (screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent ?? '').replaceAll(
    ' ',
    ' ',
  );

describe('HistorySummary', () => {
  const summary = summarizePeriod(CANDLES)!;

  it('muestra el cambio, el máximo y el mínimo con su fecha, y el volumen medio', () => {
    render(<HistorySummary summary={summary} symbol="AAPL" currency="USD" type="stock" />);

    expect(item('Cambio en el periodo')).toContain('+1.00%');
    expect(item('Máximo')).toBe('USD 112.50' + '27 nov 2026');
    expect(item('Mínimo')).toBe('USD 94.00' + '30 nov 2026');
    expect(item('Volumen medio')).toBe('2 mil');
  });

  it('es una lista de definiciones con nombre', () => {
    render(<HistorySummary summary={summary} symbol="AAPL" currency="USD" type="stock" />);

    expect(screen.getByLabelText('Resumen del periodo').tagName).toBe('DL');
  });

  it('sin volumen (divisas) omite el volumen medio', () => {
    render(
      <HistorySummary
        summary={{ ...summary, averageVolume: null }}
        symbol="EUR/USD"
        currency="USD"
        type="forex"
      />,
    );

    expect(screen.queryByText('Volumen medio')).toBeNull();
    expect(item('Máximo')).toContain('112.5000');
  });

  it('un cambio negativo va en rojo', () => {
    const { container } = render(
      <HistorySummary
        summary={{ ...summary, changePercent: -3.2 }}
        symbol="AAPL"
        currency="USD"
        type="stock"
      />,
    );

    expect(container.querySelector('[data-trend]')?.getAttribute('data-trend')).toBe('down');
  });
});
