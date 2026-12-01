// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeCandle, utc } from '../chart/lib/test-helpers';
import { HistoryTable } from './history-table';
import { buildHistoryRows } from './lib/history';

afterEach(cleanup);

const ROWS = buildHistoryRows([
  makeCandle(utc(2026, 11, 27), { open: 99, high: 101, low: 98, close: 100, volume: 1_000_000 }),
  makeCandle(utc(2026, 11, 30), { open: 100, high: 112.5, low: 99, close: 110, volume: 3_000_000 }),
  makeCandle(utc(2026, 12, 1), { open: 110, high: 111, low: 94, close: 99, volume: 2_000_000 }),
]).reverse();

const cells = (row: HTMLElement) =>
  [...row.querySelectorAll('th, td')].map((cell) =>
    (cell.textContent ?? '').replaceAll('\u00a0', ' '),
  );

describe('HistoryTable', () => {
  const props = { rows: ROWS, symbol: 'AAPL', type: 'stock', caption: 'Datos de AAPL' } as const;

  it('tiene título accesible y las columnas del encargo', () => {
    render(<HistoryTable {...props} showVolume />);

    const table = screen.getByRole('table', { name: 'Datos de AAPL' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Fecha', 'Apertura', 'Máximo', 'Mínimo', 'Cierre', 'Cambio %', 'Volumen']);
  });

  it('pinta las filas en el orden recibido (las más recientes primero) con la fecha de sesión en UTC', () => {
    render(<HistoryTable {...props} showVolume />);

    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(cells(rows[0]!)[0]).toBe('1 dic 2026');
    expect(cells(rows[1]!)[0]).toBe('30 nov 2026');
    expect(cells(rows[2]!)[0]).toBe('27 nov 2026');
  });

  it('formatea precios sin moneda, el cambio % contra el cierre anterior y el volumen compacto', () => {
    render(<HistoryTable {...props} showVolume />);

    const [latest, middle, oldest] = screen.getAllByRole('row').slice(1);
    expect(cells(latest!)).toEqual([
      '1 dic 2026',
      '110.00',
      '111.00',
      '94.00',
      '99.00',
      expect.stringContaining('-10.00%'),
      '2 M',
    ]);
    expect(cells(middle!)[2]).toBe('112.50');
    expect(cells(middle!)[5]).toContain('+10.00%');
    // La primera vela del periodo no tiene cierre anterior.
    expect(cells(oldest!)[5]).toBe('—');
  });

  it('el cambio % lleva el color de la tendencia', () => {
    const { container } = render(<HistoryTable {...props} showVolume />);

    const trends = [...container.querySelectorAll('[data-trend]')].map((el) =>
      el.getAttribute('data-trend'),
    );
    expect(trends).toEqual(['down', 'up', 'flat']);
  });

  it('sin volumen (divisas) omite la columna', () => {
    render(<HistoryTable {...props} showVolume={false} />);

    expect(screen.queryByRole('columnheader', { name: 'Volumen' })).toBeNull();
    expect(cells(screen.getAllByRole('row')[1]!)).toHaveLength(6);
  });

  it('una divisa se muestra con 5 decimales', () => {
    render(
      <HistoryTable
        rows={buildHistoryRows([
          makeCandle(utc(2026, 12, 1), {
            open: 1.0812,
            high: 1.09,
            low: 1.08,
            close: 1.08542,
            volume: 0,
          }),
        ])}
        symbol="EUR/USD"
        type="forex"
        caption="EUR/USD"
        showVolume={false}
      />,
    );

    expect(cells(screen.getAllByRole('row')[1]!).slice(1, 5)).toEqual([
      '1.08120',
      '1.09000',
      '1.08000',
      '1.08542',
    ]);
  });
});
