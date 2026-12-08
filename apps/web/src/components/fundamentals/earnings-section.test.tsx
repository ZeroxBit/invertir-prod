// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EPS_NOTE,
  EarningsHistory,
  NextEarnings,
  RECOMMENDATION_WARNING,
  RecommendationsSection,
  Unavailable,
} from './earnings-section';
import { buildEarningsRows } from './lib/earnings';
import { makeEarnings, makeQuarterRows, makeRecommendations } from './test-fixtures';

afterEach(cleanup);

const cells = (row: HTMLElement) => [...row.children].map((cell) => cell.textContent);

describe('NextEarnings', () => {
  it('muestra la próxima fecha, el trimestre y el BPA estimado', () => {
    render(
      <NextEarnings
        next={{
          fiscalYear: 2026,
          fiscalQuarter: 4,
          epsActual: null,
          epsEstimate: 1.45,
          revenueActual: null,
          revenueEstimate: null,
          reportDate: '2027-02-03',
        }}
      />,
    );

    const section = screen.getByRole('region', { name: 'Próximos resultados' });
    expect(section.textContent).toContain('3 feb 2027');
    expect(section.textContent).toContain('T4 2026');
    expect(section.textContent).toContain('BPA estimado 1.45');
    expect(section.querySelector('time')?.getAttribute('datetime')).toBe('2027-02-03');
  });

  it('sin fecha dice "Sin fecha confirmada en los próximos 30 días"', () => {
    render(<NextEarnings next={null} />);

    expect(screen.getByText('Sin fecha confirmada en los próximos 30 días')).toBeTruthy();
  });

  it('un próximo resultado sin día tampoco inventa fecha', () => {
    render(
      <NextEarnings
        next={{
          fiscalYear: 2026,
          fiscalQuarter: 4,
          epsActual: null,
          epsEstimate: null,
          revenueActual: null,
          revenueEstimate: null,
        }}
      />,
    );

    expect(screen.getByText('Sin fecha confirmada en los próximos 30 días')).toBeTruthy();
  });
});

describe('EarningsHistory', () => {
  const rows = buildEarningsRows(makeEarnings().history, makeQuarterRows());
  const renderHistory = () => {
    render(<EarningsHistory rows={rows} />);
    return screen.getByRole('table', { name: 'BPA estimado y real por trimestre' });
  };
  const rowOf = (table: HTMLElement, label: string) =>
    within(table).getByRole('rowheader', { name: label }).closest('tr') as HTMLElement;

  it('tiene la columna "BPA oficial (SEC)" además de la estimada, la real y la sorpresa', () => {
    const table = renderHistory();

    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual([
      'Trimestre',
      'Fin del trimestre',
      'BPA estimado',
      'BPA real (analistas)',
      'Sorpresa',
      'BPA oficial (SEC)',
    ]);
  });

  it('cada trimestre lleva estimado, real, sorpresa y el BPA oficial cruzado por año y trimestre', () => {
    const table = renderHistory();

    expect(cells(rowOf(table, 'T3 2026'))).toEqual([
      'T3 2026',
      '26 sep 2026Presentó: 30 sep 2026',
      '1.97',
      '2.09',
      'Superó la estimación: +6.1%',
      '0.80',
    ]);
    expect(cells(rowOf(table, 'T4 2025')).slice(2)).toEqual([
      '1.30',
      '1.20',
      'Por debajo de la estimación: -7.7%',
      '0.50',
    ]);
  });

  it('si la fuente no da el día en que se presentaron los resultados, solo muestra el fin del trimestre', () => {
    const history = makeEarnings().history.map((report) => ({ ...report, reportDate: undefined }));
    render(<EarningsHistory rows={buildEarningsRows(history, makeQuarterRows())} />);

    const table = screen.getByRole('table', { name: 'BPA estimado y real por trimestre' });
    const t3 = within(table)
      .getByRole('rowheader', { name: 'T3 2026' })
      .closest('tr') as HTMLElement;
    expect(cells(t3)[1]).toBe('26 sep 2026');
    expect(table.textContent).not.toContain('Presentó');
  });

  it('sin estimación no hay sorpresa ("—"), no un cero', () => {
    const table = renderHistory();

    expect(cells(rowOf(table, 'T1 2026')).slice(2)).toEqual(['—', '1.40', '—', '0.55']);
  });

  it('la sorpresa lleva color y texto: positiva en verde, negativa en rojo', () => {
    const table = renderHistory();

    const surprise = (label: string) =>
      rowOf(table, label).querySelectorAll('td')[3]?.firstElementChild;
    expect(surprise('T3 2026')?.className).toContain('text-positive');
    expect(surprise('T4 2025')?.className).toContain('text-negative');
  });

  it('explica la diferencia entre el BPA ajustado de los analistas y el oficial', () => {
    renderHistory();

    const note = screen.getByRole('note');
    expect(note.textContent).toBe(EPS_NOTE);
    expect(note.textContent).toContain('ajustado');
    expect(note.textContent).toContain('SEC');
  });

  it('el BPA oficial de un trimestre que la SEC no trae queda en "—"', () => {
    render(<EarningsHistory rows={buildEarningsRows(makeEarnings().history, [])} />);

    const table = screen.getByRole('table', { name: 'BPA estimado y real por trimestre' });
    expect(cells(rowOf(table, 'T3 2026')).at(-1)).toBe('—');
  });

  it('el gráfico es del BPA estimado frente al real, de antiguo a reciente', () => {
    renderHistory();

    const chart = screen.getByRole('table', { name: 'BPA estimado frente a real' });
    expect(
      within(chart)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Periodo', 'BPA estimado', 'BPA real (analistas)']);
    expect(
      within(chart)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.firstElementChild?.textContent),
    ).toEqual(['T4 25', 'T1 26', 'T2 26', 'T3 26']);
  });
});

describe('RecommendationsSection', () => {
  const renderRecs = () => render(<RecommendationsSection trends={makeRecommendations().trends} />);

  it('avisa de que no son una recomendación de inversión', () => {
    renderRecs();

    expect(RECOMMENDATION_WARNING).toBe('No son una recomendación de inversión.');
    expect(screen.getByText(/No son una recomendación de inversión\./)).toBeTruthy();
  });

  it('la tabla tiene las cifras por mes (el más reciente primero) y el total', () => {
    renderRecs();

    const table = screen.getByRole('table', {
      name: 'Recomendaciones de los analistas: cifras por mes',
    });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => cells(row))).toEqual([
      ['dic 2026', '17', '34', '8', '0', '0', '59'],
      ['nov 2026', '17', '33', '10', '0', '0', '60'],
      ['oct 2026', '17', '33', '10', '0', '0', '60'],
    ]);
  });

  it('el gráfico apila las cinco opiniones y su alternativa textual coincide con la tabla', () => {
    const { container } = renderRecs();

    const alt = screen.getByRole('table', { name: 'Recomendaciones de los analistas por mes' });
    // La tabla alternativa va dentro de un contenedor sr-only (no ensancha la página en el móvil).
    expect(alt.parentElement?.className).toContain('sr-only');
    expect(
      within(alt)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Periodo', 'Compra fuerte', 'Compra', 'Mantener', 'Venta', 'Venta fuerte']);
    // Barras apiladas: una sola columna de rectángulos por mes (los de venta valen 0).
    expect(container.querySelectorAll('rect[data-series="strongBuy"]')).toHaveLength(3);
  });
});

describe('Unavailable', () => {
  it('dice "No disponible" y que viene de Finnhub (opcional)', () => {
    render(<Unavailable what="Las recomendaciones de los analistas" />);

    expect(screen.getByText('No disponible')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('vienen de Finnhub');
  });
});
