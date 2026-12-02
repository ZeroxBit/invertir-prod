// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MovingAveragesTable } from './moving-averages-table';
import { OscillatorsTable } from './oscillators-table';
import { PivotsTable } from './pivots-table';
import { SignalBadge } from './signal-badge';
import { makeMovingAverages, makeOscillators, makePivots } from './test-fixtures';

afterEach(cleanup);

const bodyRows = (table: HTMLElement) => within(table).getAllByRole('row').slice(1);
const cellTexts = (row: HTMLElement) =>
  [...row.querySelectorAll('th, td')].map((cell) => cell.textContent);

describe('SignalBadge', () => {
  it.each([
    ['strong_buy', 'Compra fuerte', 'text-positive', true],
    ['buy', 'Compra', 'text-positive', false],
    ['neutral', 'Neutral', 'text-muted-foreground', false],
    ['sell', 'Venta', 'text-negative', false],
    ['strong_sell', 'Venta fuerte', 'text-negative', true],
  ] as const)(
    '%s muestra "%s" en su color; las fuertes en negrita',
    (signal, label, color, bold) => {
      render(<SignalBadge signal={signal} />);

      const badge = screen.getByText(label);
      expect(badge.className).toContain(color);
      expect(badge.className.includes('font-bold')).toBe(bold);
      expect(badge.querySelector('[aria-hidden="true"]')).not.toBeNull();
    },
  );

  it('sin señal muestra "Sin datos" o el texto indicado', () => {
    const { rerender } = render(<SignalBadge signal={null} />);
    expect(screen.getByText('Sin datos')).toBeTruthy();

    rerender(<SignalBadge signal={null} fallback="Sin señal" />);
    expect(screen.getByText('Sin señal')).toBeTruthy();
  });
});

describe('MovingAveragesTable', () => {
  function renderTable(symbol = 'AAPL', type: 'stock' | 'forex' = 'stock') {
    render(
      <MovingAveragesTable
        rows={makeMovingAverages()}
        symbol={symbol}
        type={type}
        caption="Medias móviles de AAPL (Diario)"
      />,
    );
    return screen.getByRole('table', { name: 'Medias móviles de AAPL (Diario)' });
  }

  it('tiene las columnas Periodo, Simple y Exponencial, y una fila por periodo', () => {
    const table = renderTable();

    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Periodo', 'Simple (SMA)', 'Exponencial (EMA)']);
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual(['MA5', 'MA10', 'MA20', 'MA50', 'MA100', 'MA200']);
  });

  it('cada media lleva su valor con los decimales del activo y su señal', () => {
    const table = renderTable();

    const [ma5, , , ma50] = bodyRows(table);
    expect(cellTexts(ma5!)).toEqual(['MA5', '350.12▲Compra', '351.40▲Compra']);
    expect(cellTexts(ma50!)).toEqual(['MA50', '360.75▼Venta', '355.20▼Venta']);
  });

  it('una media sin velas suficientes muestra "—" y "Sin datos"', () => {
    const table = renderTable();

    const ma200 = bodyRows(table)[5];
    expect(cellTexts(ma200!)).toEqual(['MA200', '—Sin datos', '330.50▲Compra']);
  });

  it('una divisa usa 5 decimales', () => {
    render(
      <MovingAveragesTable
        rows={[
          {
            period: 5,
            simple: { value: 1.08123, signal: 'buy' },
            exponential: { value: 1.0805, signal: 'sell' },
          },
        ]}
        symbol="EUR/USD"
        type="forex"
        caption="x"
      />,
    );

    expect(cellTexts(bodyRows(screen.getByRole('table'))[0]!)).toEqual([
      'MA5',
      '1.08123▲Compra',
      '1.08050▼Venta',
    ]);
  });
});

describe('OscillatorsTable', () => {
  function renderTable() {
    render(<OscillatorsTable rows={makeOscillators()} caption="Osciladores de AAPL (Diario)" />);
    return screen.getByRole('table', { name: 'Osciladores de AAPL (Diario)' });
  }

  it('tiene las columnas Indicador, Valor y Señal', () => {
    const table = renderTable();

    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Indicador', 'Valor', 'Señal']);
  });

  it('muestra el valor con 2 decimales y la señal', () => {
    const rows = bodyRows(renderTable());

    expect(cellTexts(rows[1]!)).toEqual(['MACD(12,26,9)', '1.23', '▲Compra']);
    expect(cellTexts(rows[2]!)).toEqual(['ADX(14)', '31.90', '▲▲Compra fuerte']);
  });

  it('muestra la nota junto a la señal', () => {
    const rows = bodyRows(renderTable());

    expect(cellTexts(rows[0]!)).toEqual(['RSI(14)', '72.46', '–NeutralSobrecompra']);
    expect(within(rows[0]!).getByText('Sobrecompra').className).toContain('text-muted-foreground');
  });

  it('un indicador sin velas suficientes muestra "—" y "Sin datos"', () => {
    const rows = bodyRows(renderTable());

    expect(cellTexts(rows[3]!)).toEqual(['CCI(14)', '—', 'Sin datos']);
  });

  it('un indicador con valor pero sin señal (ATR) muestra "Sin señal" y su nota, no "Sin datos"', () => {
    const rows = bodyRows(renderTable());

    expect(cellTexts(rows[4]!)).toEqual(['ATR(14)', '5.68', 'Sin señalVolatilidad alta']);
  });
});

describe('PivotsTable', () => {
  function renderTable() {
    render(
      <PivotsTable
        rows={makePivots()}
        symbol="AAPL"
        type="stock"
        caption="Puntos pivote de AAPL"
      />,
    );
    return screen.getByRole('table', { name: 'Puntos pivote de AAPL' });
  }

  it('tiene las columnas Método, S3, S2, S1, Pivote, R1, R2 y R3', () => {
    const table = renderTable();

    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Método', 'S3', 'S2', 'S1', 'Pivote', 'R1', 'R2', 'R3']);
  });

  it('el método clásico lleva los 7 niveles', () => {
    const [classic] = bodyRows(renderTable());

    expect(cellTexts(classic!)).toEqual([
      'Clásico',
      '330.10',
      '340.20',
      '347.30',
      '352.40',
      '358.50',
      '364.60',
      '372.70',
    ]);
  });

  it('DeMark solo tiene S1, pivote y R1: el resto va con "—"', () => {
    const [, demark] = bodyRows(renderTable());

    expect(cellTexts(demark!)).toEqual([
      'DeMark',
      '—',
      '—',
      '346.50',
      '351.25',
      '357.75',
      '—',
      '—',
    ]);
  });

  it('una divisa usa 5 decimales', () => {
    render(
      <PivotsTable
        rows={[{ method: 'demark', label: 'DeMark', s1: 1.0801, pivot: 1.0842, r1: 1.0903 }]}
        symbol="EUR/USD"
        type="forex"
        caption="x"
      />,
    );

    expect(cellTexts(bodyRows(screen.getByRole('table'))[0]!)).toEqual([
      'DeMark',
      '—',
      '—',
      '1.08010',
      '1.08420',
      '1.09030',
      '—',
      '—',
    ]);
  });

  it('las tablas tienen scroll propio en un contenedor relative', () => {
    const table = renderTable();

    expect(table.parentElement?.className).toContain('overflow-x-auto');
    expect(table.parentElement?.className).toContain('relative');
  });
});
