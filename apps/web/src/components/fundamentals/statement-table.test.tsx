// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeAnnualRows, makeQuarterRows, makeRow } from './test-fixtures';
import { buildStatementTable } from './lib/statements';
import { StatementTable } from './statement-table';

afterEach(cleanup);

function renderTable(statement: 'income' | 'balance' | 'cashflow' = 'income', quarters = false) {
  const rows = quarters ? makeQuarterRows() : makeAnnualRows();
  render(
    <StatementTable
      data={buildStatementTable(rows, statement)}
      caption="Estado de resultados anual de AMD"
    />,
  );
  return screen.getByRole('table', { name: 'Estado de resultados anual de AMD' });
}

const rowOf = (table: HTMLElement, label: string) =>
  within(table).getByRole('rowheader', { name: label }).closest('tr') as HTMLElement;
const cells = (row: HTMLElement) => [...row.querySelectorAll('td')].map((cell) => cell.textContent);

describe('StatementTable', () => {
  it('los periodos son columnas, el más reciente a la izquierda, con su fecha de cierre', () => {
    const table = renderTable();

    const headers = within(table).getAllByRole('columnheader');
    expect(headers.map((header) => header.textContent)).toEqual([
      'Partida',
      'FY 202527 dic 2025',
      'FY 202428 dic 2024',
      'FY 202330 dic 2023',
    ]);
    expect(headers.every((header) => header.getAttribute('scope') === 'col')).toBe(true);
  });

  it('las partidas son filas con encabezado de fila, y las cifras van en millones', () => {
    const table = renderTable();

    expect(cells(rowOf(table, 'Ingresos'))).toEqual(['34,639', '25,785', '22,680']);
    expect(cells(rowOf(table, 'Utilidad neta'))).toEqual(['4,335', '1,641', '-300']);
  });

  it('todos los importes llevan los mismos decimales: con cifras de miles de millones, enteros', () => {
    const table = renderTable();

    // 85.6 millones ya no lleva un decimal suelto entre cifras enteras.
    expect(cells(rowOf(table, 'Gastos por intereses'))).toEqual(['86', '—', '—']);
    expect(cells(rowOf(table, 'Ingresos'))).toEqual(['34,639', '25,785', '22,680']);
    const decimals = [...table.querySelectorAll('tbody td')]
      .map((cell) => cell.textContent ?? '')
      .filter((text) => text !== '—' && !/^-?\d+\.\d{2}$/.test(text)) // sin los por acción
      .filter((text) => text.includes('.'));
    expect(decimals).toEqual([]);
  });

  it('una empresa pequeña (ningún importe llega a 1,000 millones) lleva un decimal en todos', () => {
    const rows = [
      makeRow(2025, 'FY', {
        income: { revenue: 850_000_000, netIncome: 92_000_000, grossProfit: 400_000_000 },
      }),
      makeRow(2024, 'FY', { income: { revenue: 700_000_000, netIncome: 34_500_000 } }),
    ];
    render(
      <StatementTable
        data={buildStatementTable(rows, 'income')}
        caption="Estado de resultados anual de AMD"
      />,
    );
    const table = screen.getByRole('table', { name: 'Estado de resultados anual de AMD' });

    expect(cells(rowOf(table, 'Ingresos'))).toEqual(['850.0', '700.0']);
    expect(cells(rowOf(table, 'Utilidad neta'))).toEqual(['92.0', '34.5']);
    expect(cells(rowOf(table, 'Utilidad bruta'))).toEqual(['400.0', '—']);
  });

  it('los importes por acción van con 2 decimales y no en millones', () => {
    const table = renderTable();

    expect(cells(rowOf(table, 'BPA diluido'))).toEqual(['2.65', '1.00', '-0.19']);
  });

  it('las acciones van en millones', () => {
    const table = renderTable();

    expect(cells(rowOf(table, 'Acciones diluidas (promedio)'))).toEqual(['1,636', '—', '—']);
  });

  it('sin dato en un periodo muestra "—" en gris, nunca un cero', () => {
    const table = renderTable();

    const cost = [...rowOf(table, 'Costo de ventas').querySelectorAll('td')];
    expect(cost.map((cell) => cell.textContent)).toEqual(['17,487', '—', '—']);
    expect(cost[1]?.className).toContain('text-muted-foreground');
    expect(cost[0]?.className).not.toContain('text-muted-foreground');
  });

  it('solo hay filas de partidas con datos (las demás se ocultan)', () => {
    const table = renderTable();

    const labels = within(table)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent);
    expect(labels).toHaveLength(8);
    expect(labels).not.toContain('Inventarios');
    expect(labels).not.toContain('Impuestos a la utilidad');
  });

  it('los totales (utilidad bruta, operativa y neta) van en negrita', () => {
    const table = renderTable();

    expect(within(table).getByRole('rowheader', { name: 'Utilidad bruta' }).className).toContain(
      'font-semibold',
    );
    expect(within(table).getByRole('rowheader', { name: 'Costo de ventas' }).className).toContain(
      'font-normal',
    );
    expect(rowOf(table, 'Utilidad neta').querySelector('td')?.className).toContain('font-semibold');
  });

  it('la primera columna queda fija al desplazar en horizontal', () => {
    const table = renderTable();

    const header = within(table).getByRole('columnheader', { name: 'Partida' });
    expect(header.className).toContain('sticky');
    expect(header.className).toContain('left-0');
    for (const rowHeader of within(table).getAllByRole('rowheader')) {
      expect(rowHeader.className).toContain('sticky');
      expect(rowHeader.className).toContain('left-0');
      // Con fondo opaco: las cifras no se ven a través al pasar por debajo.
      expect(rowHeader.className).toContain('bg-surface');
    }
  });

  it('la tabla tiene su propio scroll horizontal (y es relative)', () => {
    const table = renderTable();

    expect(table.parentElement?.className).toContain('overflow-x-auto');
    expect(table.parentElement?.className).toContain('relative');
  });

  it('los periodos calculados llevan un asterisco y el texto "Calculado a partir de los acumulados"', () => {
    const table = renderTable('income', true);

    const headers = within(table).getAllByRole('columnheader').slice(1);
    const derived = headers.filter((header) => header.textContent?.includes('*'));
    expect(derived.map((header) => header.textContent?.slice(0, 7))).toEqual([
      'T3 2026',
      'T2 2026',
      'T4 2025',
    ]);
    expect(
      derived[0]?.querySelector('[title="Calculado a partir de los acumulados"]'),
    ).not.toBeNull();
    expect(derived[0]?.querySelector('.sr-only')?.textContent).toBe(
      ' (calculado a partir de los acumulados)',
    );
    // T1 2026 viene de un informe: sin asterisco.
    expect(headers[2]?.textContent).not.toContain('*');
  });

  it('un periodo anual no lleva asterisco', () => {
    const table = renderTable();

    expect(table.textContent).not.toContain('*');
  });

  it('el balance y el flujo de efectivo usan sus partidas', () => {
    const balance = renderTable('balance');
    expect(cells(rowOf(balance, 'Activos totales'))).toEqual(['76,926', '69,226', '67,885']);
    expect(cells(rowOf(balance, 'Capital contable'))).toEqual(['62,999', '57,000', '55,000']);
    cleanup();

    const cashflow = renderTable('cashflow');
    expect(cells(rowOf(cashflow, 'Flujo de caja libre'))).toEqual(['6,735', '2,405', '—']);
    expect(cells(rowOf(cashflow, 'Inversión en activos fijos (CAPEX)'))).toEqual(['974', '—', '—']);
  });
});
