// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeAnnualRows, makeQuarterRows, makeRatiosHistory, makeRow } from './test-fixtures';
import { StatementCharts } from './statement-charts';

afterEach(cleanup);

const NBSP = ' ';
const chartTitles = () =>
  [...document.querySelectorAll('figcaption > span:first-child')].map((node) => node.textContent);
/** Valores de una tabla alternativa (sr-only) de un gráfico, por serie. */
function altTable(name: string) {
  const table = screen.getByRole('table', { name });
  const headers = within(table)
    .getAllByRole('columnheader')
    .map((cell) => cell.textContent);
  const rows = within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...row.children].map((cell) => cell.textContent));
  return { headers, rows };
}

describe('StatementCharts: resultados', () => {
  it('muestra "Ingresos y utilidad neta" y "Márgenes"', () => {
    render(
      <StatementCharts
        statement="income"
        periodType="annual"
        rows={makeAnnualRows()}
        currency="USD"
        ratiosHistory={makeRatiosHistory().points}
      />,
    );

    expect(chartTitles()).toEqual(['Ingresos y utilidad neta', 'Márgenes']);
  });

  it('sin el histórico de ratios (la petición falló) no se dibujan los márgenes, pero sí las barras', () => {
    render(
      <StatementCharts
        statement="income"
        periodType="annual"
        rows={makeAnnualRows()}
        currency="USD"
        ratiosHistory={null}
      />,
    );

    expect(chartTitles()).toEqual(['Ingresos y utilidad neta']);
  });

  it('las barras son los mismos importes que la tabla, de antiguo a reciente y en millones', () => {
    render(
      <StatementCharts
        statement="income"
        periodType="annual"
        rows={makeAnnualRows()}
        currency="USD"
      />,
    );

    const { headers, rows } = altTable('Ingresos y utilidad neta');
    expect(headers).toEqual(['Periodo', 'Ingresos', 'Utilidad neta']);
    expect(rows).toEqual([
      ['2023', `22,680${NBSP}M`, `-300${NBSP}M`],
      ['2024', `25,785${NBSP}M`, `1,641${NBSP}M`],
      ['2025', `34,639${NBSP}M`, `4,335${NBSP}M`],
    ]);
  });

  it('los importes de los gráficos llevan los mismos decimales que la tabla (enteros con miles de millones)', () => {
    const rows = makeAnnualRows();
    render(<StatementCharts statement="income" periodType="annual" rows={rows} currency="USD" />);

    const { rows: values } = altTable('Ingresos y utilidad neta');
    expect(values.flat().filter((text) => text?.includes('.'))).toEqual([]);
  });

  it('en una empresa pequeña (menos de 1,000 millones) los tooltips llevan un decimal', () => {
    const rows = [
      makeRow(2025, 'FY', { income: { revenue: 850_000_000, netIncome: 92_000_000 } }),
      makeRow(2024, 'FY', { income: { revenue: 700_000_000, netIncome: 34_500_000 } }),
    ];
    render(<StatementCharts statement="income" periodType="annual" rows={rows} currency="USD" />);

    const { rows: values } = altTable('Ingresos y utilidad neta');
    expect(values).toEqual([
      ['2024', `700.0${NBSP}M`, `34.5${NBSP}M`],
      ['2025', `850.0${NBSP}M`, `92.0${NBSP}M`],
    ]);
  });

  it('la utilidad neta negativa se dibuja como barra negativa (hacia abajo)', () => {
    const { container } = render(
      <StatementCharts
        statement="income"
        periodType="annual"
        rows={makeAnnualRows()}
        currency="USD"
      />,
    );

    const negative = container.querySelector('rect[data-series="netIncome"][data-category="2023"]');
    expect(Number(negative?.getAttribute('data-value'))).toBe(-300_000_000);
  });

  it('los márgenes salen del histórico de ratios (los de la pestaña Ratios) y un hueco queda como "Sin dato"', () => {
    const rows = [
      makeRow(2025, 'FY', { income: { revenue: 1000, netIncome: 100 } }),
      makeRow(2024, 'FY', { income: { revenue: 800, netIncome: 40 } }),
    ];
    const point = (fiscalYear: number, operatingMargin: number | null) => ({
      ...makeRatiosHistory().points[0]!,
      fiscalYear,
      periodEnd: `${fiscalYear}-12-31`,
      grossMargin: 0.5,
      operatingMargin,
      netMargin: fiscalYear === 2025 ? 0.1 : 0.05,
    });
    render(
      <StatementCharts
        statement="income"
        periodType="annual"
        rows={rows}
        currency="USD"
        ratiosHistory={[point(2025, null), point(2024, 0.1)]}
      />,
    );

    const { headers, rows: data } = altTable('Márgenes');
    expect(headers).toEqual(['Periodo', 'Margen bruto', 'Margen operativo', 'Margen neto']);
    expect(data).toEqual([
      ['2024', '50.0%', '10.0%', '5.0%'],
      ['2025', '50.0%', 'Sin dato', '10.0%'],
    ]);
  });

  it('una empresa que no declara la utilidad bruta (WMT) muestra su margen bruto deducido, no un hueco', () => {
    // La tabla no tiene utilidad bruta, pero el ratio de la API la deduce (25 %).
    const rows = [
      makeRow(2025, 'FY', { income: { revenue: 1000, costOfRevenue: 750, netIncome: 30 } }),
    ];
    const point = {
      ...makeRatiosHistory().points[0]!,
      fiscalYear: 2025,
      grossMargin: 0.25,
      operatingMargin: 0.05,
      netMargin: 0.03,
    };
    render(
      <StatementCharts
        statement="income"
        periodType="annual"
        rows={rows}
        currency="USD"
        ratiosHistory={[point]}
      />,
    );

    expect(altTable('Márgenes').rows).toEqual([['2025', '25.0%', '5.0%', '3.0%']]);
  });

  it('los márgenes no se calculan con las filas: sin punto en el histórico, hueco', () => {
    const rows = [
      makeRow(2025, 'FY', {
        income: { revenue: 1000, grossProfit: 500, operatingIncome: 100, netIncome: 100 },
      }),
    ];
    const point = {
      ...makeRatiosHistory().points[0]!,
      fiscalYear: 2020,
      grossMargin: 0.9,
      operatingMargin: 0.9,
      netMargin: 0.9,
    };
    const { container } = render(
      <StatementCharts
        statement="income"
        periodType="annual"
        rows={rows}
        currency="USD"
        ratiosHistory={[point]}
      />,
    );

    expect(chartTitles()).toEqual(['Ingresos y utilidad neta']);
    expect(container.querySelector('figure[aria-label="Márgenes"]')).toBeNull();
  });

  it('los trimestres se rotulan T3 26 en el eje', () => {
    render(
      <StatementCharts
        statement="income"
        periodType="quarter"
        rows={makeQuarterRows()}
        currency="USD"
      />,
    );

    expect(altTable('Ingresos y utilidad neta').rows.map((row) => row[0])).toEqual([
      'T4 25',
      'T1 26',
      'T2 26',
      'T3 26',
    ]);
  });

  it('una serie sin ningún dato no sale (ni en la leyenda)', () => {
    const rows = [makeRow(2025, 'FY', { income: { revenue: 1000, netIncome: null } })];
    render(<StatementCharts statement="income" periodType="annual" rows={rows} currency="USD" />);

    expect(altTable('Ingresos y utilidad neta').headers).toEqual(['Periodo', 'Ingresos']);
  });

  it('sin ningún dato no pinta gráficos', () => {
    const { container } = render(
      <StatementCharts
        statement="income"
        periodType="annual"
        rows={[makeRow(2025, 'FY')]}
        currency="USD"
      />,
    );

    expect(container.querySelector('figure')).toBeNull();
  });
});

describe('StatementCharts: balance y flujo de efectivo', () => {
  it('balance: activos, pasivos y capital contable', () => {
    render(
      <StatementCharts
        statement="balance"
        periodType="annual"
        rows={makeAnnualRows()}
        currency="USD"
      />,
    );

    expect(chartTitles()).toEqual(['Activos, pasivos y capital contable']);
    const { headers, rows } = altTable('Activos, pasivos y capital contable');
    expect(headers).toEqual(['Periodo', 'Activos totales', 'Pasivos totales', 'Capital contable']);
    expect(rows[2]).toEqual(['2025', `76,926${NBSP}M`, `13,927${NBSP}M`, `62,999${NBSP}M`]);
  });

  it('flujo de efectivo: flujo operativo y flujo de caja libre, con el hueco de 2023 como "Sin dato"', () => {
    const { container } = render(
      <StatementCharts
        statement="cashflow"
        periodType="annual"
        rows={makeAnnualRows()}
        currency="USD"
      />,
    );

    expect(chartTitles()).toEqual(['Flujo operativo y flujo de caja libre']);
    const { rows } = altTable('Flujo operativo y flujo de caja libre');
    expect(rows[0]).toEqual(['2023', `1,667${NBSP}M`, 'Sin dato']);
    // No hay barra del flujo libre de 2023: un hueco, no un cero.
    expect(container.querySelector('rect[data-series="free"][data-category="2023"]')).toBeNull();
    expect(
      container.querySelector('rect[data-series="operating"][data-category="2023"]'),
    ).not.toBeNull();
  });

  it('indica la unidad sobre el gráfico', () => {
    render(
      <StatementCharts
        statement="balance"
        periodType="annual"
        rows={makeAnnualRows()}
        currency="USD"
      />,
    );

    expect(screen.getByText(/Millones de USD/)).toBeTruthy();
  });
});
