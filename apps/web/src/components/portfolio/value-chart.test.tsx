// @vitest-environment jsdom
import type { PortfolioHistoryPoint } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastChart, charts, resetCharts } from '@/components/chart/lightweight-charts-mock';
import { ValueChart, type ValueChartProps } from './value-chart';
import { makeHistory } from './test-fixtures';

vi.mock(
  'lightweight-charts',
  async () => (await import('@/components/chart/lightweight-charts-mock')).mock,
);

const theme = vi.hoisted(() => ({ current: 'light' }));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: theme.current }) }));

const NBSP = ' ';
const unix = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;

beforeEach(() => {
  resetCharts();
  theme.current = 'light';
});

afterEach(cleanup);

function renderChart(overrides: Partial<ValueChartProps> = {}) {
  const props: ValueChartProps = {
    points: makeHistory().points,
    currency: 'USD',
    range: '1Y',
    onRangeChange: vi.fn(),
    loading: false,
    failed: false,
    onRetry: vi.fn(),
    ...overrides,
  };
  const view = render(<ValueChart {...props} />);
  return {
    ...view,
    props,
    update: (next: Partial<ValueChartProps>) => view.rerender(<ValueChart {...props} {...next} />),
  };
}

const series = () => lastChart().live('Line');
/** Series que se ven (la invisible solo guarda las fechas del eje). */
const lines = () => series().filter((line) => line.options['visible'] !== false);
const calendarSeries = () => series().find((line) => line.options['visible'] === false)!;
/** El capital aportado es la línea discontinua; el valor, la continua. Un tramo continuo = una serie. */
const capitalLines = () => lines().filter((line) => line.options['lineStyle'] === 2);
const valueLines = () => lines().filter((line) => line.options['lineStyle'] === undefined);
const valueSeries = () => valueLines()[0]!;
const capitalSeries = () => capitalLines()[0]!;
const values = (list: ReturnType<typeof series>) =>
  list.map((line) => line.data.map((row) => row['value']));

describe('ValueChart: dibujo', () => {
  it('dibuja dos líneas: el valor (continua) y el capital aportado (discontinua)', () => {
    renderChart();
    expect(charts).toHaveLength(1);
    expect(lines()).toHaveLength(2);
    expect(capitalSeries().options['lineStyle']).toBe(2); // Dashed
    expect(valueSeries().options['lineStyle']).toBeUndefined();
    expect(valueSeries().data.map((row) => row['value'])).toEqual([2500, 2550, 2640]);
    expect(capitalSeries().data.map((row) => row['value'])).toEqual([2300, 2300, 2300]);
    expect(valueSeries().data.map((row) => row.time)).toEqual([
      unix('2026-12-03'),
      unix('2026-12-04'),
      unix('2026-12-07'),
    ]);
    expect(lastChart().fitContent).toHaveBeenCalled();
  });

  it('un punto sin dato corta la línea en dos series: nada une el antes y el después', () => {
    const points: PortfolioHistoryPoint[] = [
      { date: '2026-12-01', value: 100, netContributed: 90 },
      { date: '2026-12-02', value: null, netContributed: 90 },
      { date: '2026-12-03', value: 120, netContributed: null },
      { date: '2026-12-04', value: 130, netContributed: 90 },
      { date: '2026-12-05', value: 140, netContributed: 90 },
    ];
    renderChart({ points });

    // El valor: un tramo antes del hueco y otro después, cada uno en su serie.
    expect(values(valueLines())).toEqual([[100], [120, 130, 140]]);
    // El capital: la fecha sin dato del 3 también lo corta.
    expect(values(capitalLines())).toEqual([
      [90, 90],
      [90, 90],
    ]);
    // Ninguna serie con dato tiene filas vacías ni ceros.
    for (const line of lines()) {
      expect(line.data.every((row) => typeof row['value'] === 'number')).toBe(true);
      expect(line.data.some((row) => row['value'] === 0)).toBe(false);
    }
  });

  it('un hueco largo (131 fechas) no se une con una recta: los extremos van en series distintas', () => {
    const days = Array.from({ length: 140 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
      const missing = index >= 5 && index < 136;
      return { date, value: missing ? null : 100 + index, netContributed: 100 };
    });
    renderChart({ points: days });

    const [before, after] = valueLines();
    expect(valueLines()).toHaveLength(2);
    expect(before?.data).toHaveLength(5);
    expect(after?.data).toHaveLength(4);
    // Entre el último punto de un tramo y el primero del otro hay 131 fechas, pero ninguna serie
    // contiene a la vez los dos extremos.
    const lastBefore = before!.data.at(-1)!.time;
    const firstAfter = after!.data[0]!.time;
    expect((firstAfter - lastBefore) / 86_400).toBe(132);
    expect(capitalLines()).toHaveLength(1);
  });

  it('una serie invisible con todas las fechas conserva el eje del tiempo, también en los huecos', () => {
    const points: PortfolioHistoryPoint[] = [
      { date: '2026-12-01', value: 100, netContributed: null },
      { date: '2026-12-02', value: null, netContributed: null },
      { date: '2026-12-03', value: 120, netContributed: 90 },
    ];
    renderChart({ points });

    expect(calendarSeries().data).toEqual([
      { time: unix('2026-12-01') },
      { time: unix('2026-12-02') },
      { time: unix('2026-12-03') },
    ]);
    expect(calendarSeries().options['crosshairMarkerVisible']).toBe(false);
  });

  it('el capital aportado va en escalones: cambia de golpe, no en rampa', () => {
    renderChart({
      points: [
        { date: '2026-12-01', value: 100, netContributed: 100 },
        { date: '2026-12-02', value: 101, netContributed: 100 },
        { date: '2026-12-07', value: 150, netContributed: 150 },
      ],
    });

    expect(capitalSeries().options['lineType']).toBe(1); // WithSteps
    // El valor del portafolio, en cambio, es una línea normal.
    expect(valueSeries().options['lineType']).toBeUndefined();
  });

  it('un tramo de una sola fecha se marca con un punto para que se vea; los largos, no', () => {
    const data = [100, 100, 100, null, 130, null, 100, 100, 100];
    renderChart({
      points: data.map((value, index) => ({
        date: `2026-12-0${index + 1}`,
        value,
        netContributed: 100,
      })),
    });

    expect(values(valueLines())).toEqual([[100, 100, 100], [130], [100, 100, 100]]);
    expect(valueLines().map((line) => line.options['pointMarkersVisible'])).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('con 3 puntos o menos marca los puntos para que se vea; con más, no', () => {
    const { update } = renderChart({ points: makeHistory().points.slice(0, 1) });
    expect(valueSeries().options['pointMarkersVisible']).toBe(true);
    expect(capitalSeries().options['pointMarkersVisible']).toBe(true);

    const many = Array.from({ length: 10 }, (_, index) => ({
      date: `2026-12-${String(index + 1).padStart(2, '0')}`,
      value: 100 + index,
      netContributed: 100,
    }));
    update({ points: many });
    expect(valueSeries().options['pointMarkersVisible']).toBe(false);
  });

  it('con un solo punto dibuja igualmente y la leyenda enseña sus valores', () => {
    renderChart({ points: [{ date: '2026-12-03', value: 2500, netContributed: 2300 }] });
    expect(lines()).toHaveLength(2);
    expect(screen.getByTestId('legend-value').textContent).toBe(`USD${NBSP}2,500.00`);
    expect(screen.getByTestId('legend-capital').textContent).toBe(`USD${NBSP}2,300.00`);
  });

  it('ordena los puntos aunque lleguen desordenados (la librería lo exige)', () => {
    renderChart({
      points: [
        { date: '2026-12-07', value: 3, netContributed: 1 },
        { date: '2026-12-03', value: 1, netContributed: 1 },
        { date: '2026-12-04', value: 2, netContributed: 1 },
      ],
    });
    expect(valueSeries().data.map((row) => row['value'])).toEqual([1, 2, 3]);
  });

  it('usa los tokens del tema y vuelve a leerlos al cambiar de tema, sin recrear el gráfico', () => {
    const { update } = renderChart();
    const chart = lastChart();
    const before = chart.applyOptions.mock.calls.length;
    theme.current = 'dark';
    update({});
    expect(charts).toHaveLength(1);
    expect(chart.applyOptions.mock.calls.length).toBeGreaterThan(before);
  });

  it('se destruye al desmontar', () => {
    const { unmount } = renderChart();
    const chart = lastChart();
    unmount();
    expect(chart.removed).toBe(true);
  });
});

describe('ValueChart: leyenda y cursor', () => {
  it('sin cursor enseña los valores de la última fecha', () => {
    renderChart();
    expect(screen.getByTestId('legend-value').textContent).toBe(`USD${NBSP}2,640.00`);
    expect(screen.getByTestId('legend-capital').textContent).toBe(`USD${NBSP}2,300.00`);
    expect(screen.getByTestId('legend-date').textContent).toBe('7 dic 2026');
  });

  it('al pasar el cursor enseña el valor de esa fecha y al salir vuelve a la última', () => {
    renderChart();
    act(() => lastChart().moveCrosshair(unix('2026-12-03')));
    expect(screen.getByTestId('legend-value').textContent).toBe(`USD${NBSP}2,500.00`);
    expect(screen.getByTestId('legend-date').textContent).toBe('3 dic 2026');

    act(() => lastChart().moveCrosshair(null));
    expect(screen.getByTestId('legend-value').textContent).toBe(`USD${NBSP}2,640.00`);
  });

  it('el valor de un hueco es "Sin dato" en la leyenda, no cero', () => {
    renderChart({
      points: [
        { date: '2026-12-01', value: 100, netContributed: 90 },
        { date: '2026-12-02', value: null, netContributed: 90 },
      ],
    });
    expect(screen.getByTestId('legend-value').textContent).toBe('Sin dato');
    expect(screen.getByTestId('legend-capital').textContent).toBe(`USD${NBSP}90.00`);
  });

  it('usa la divisa elegida', () => {
    renderChart({ currency: 'MXN' });
    expect(screen.getByTestId('legend-value').textContent).toBe(`MXN${NBSP}2,640.00`);
  });

  it('describe el gráfico para lectores de pantalla', () => {
    renderChart();
    const image = screen.getByRole('img', { name: /Gráfico del valor del portafolio/ });
    expect(image.getAttribute('aria-label')).toContain('1 año');
    expect(document.body.textContent).toContain('del 3 dic 2026 al 7 dic 2026');
  });
});

describe('ValueChart: huecos', () => {
  const withGap: PortfolioHistoryPoint[] = [
    { date: '2026-12-01', value: 100, netContributed: 90 },
    { date: '2026-12-02', value: null, netContributed: 90 },
    { date: '2026-12-03', value: null, netContributed: 90 },
    { date: '2026-12-04', value: 130, netContributed: 90 },
  ];

  it('con huecos explica bajo el gráfico que faltan precios históricos en esas fechas', () => {
    renderChart({ points: withGap });

    expect(screen.getByTestId('chart-gaps').textContent).toBe(
      'Faltan precios históricos del 2 dic 2026 al 3 dic 2026 (2 fechas): ahí el valor no se dibuja.',
    );
  });

  it('una sola fecha, varios tramos y capital sin tipo de cambio se explican por separado', () => {
    const { update } = renderChart({
      points: [
        { date: '2026-12-01', value: 100, netContributed: 90 },
        { date: '2026-12-02', value: null, netContributed: null },
        { date: '2026-12-03', value: 110, netContributed: 90 },
      ],
    });
    expect(screen.getByTestId('chart-gaps').textContent).toBe(
      'Faltan precios históricos el 2 dic 2026: ahí el valor no se dibuja.' +
        'Faltan tipos de cambio el 2 dic 2026: ahí el capital aportado no se dibuja.',
    );

    update({
      points: [
        { date: '2026-12-01', value: null, netContributed: 90 },
        { date: '2026-12-02', value: 100, netContributed: 90 },
        { date: '2026-12-03', value: null, netContributed: 90 },
        { date: '2026-12-04', value: null, netContributed: 90 },
        { date: '2026-12-05', value: 100, netContributed: 90 },
      ],
    });
    expect(screen.getByTestId('chart-gaps').textContent).toBe(
      'Faltan precios históricos en 2 tramos (3 fechas en total): ahí el valor no se dibuja.',
    );
  });

  it('sin huecos no hay nota', () => {
    renderChart();
    expect(screen.queryByTestId('chart-gaps')).toBeNull();
  });

  it('al pasar el cursor por un hueco la leyenda dice "Sin dato" en el valor, no el valor vecino', () => {
    renderChart({ points: withGap });

    act(() => lastChart().moveCrosshair(unix('2026-12-02')));

    expect(screen.getByTestId('legend-value').textContent).toBe('Sin dato');
    expect(screen.getByTestId('legend-capital').textContent).toBe(`USD${NBSP}90.00`);
    expect(screen.getByTestId('legend-date').textContent).toBe('2 dic 2026');
  });

  it('al llegar datos nuevos quita las series anteriores en vez de acumularlas', () => {
    const { update } = renderChart({ points: withGap });
    expect(valueLines()).toHaveLength(2);

    update({ points: makeHistory().points });

    expect(valueLines()).toHaveLength(1);
    expect(capitalLines()).toHaveLength(1);
    expect(series().filter((line) => line.options['visible'] === false)).toHaveLength(1);
  });

  it('el cambio de tema recolorea todos los tramos', () => {
    const { update } = renderChart({ points: withGap });
    const before = valueLines().map((line) => line.applyOptions.mock.calls.length);

    theme.current = 'dark';
    update({});

    valueLines().forEach((line, index) => {
      expect(line.applyOptions.mock.calls.length).toBeGreaterThan(before[index]!);
    });
  });
});

describe('ValueChart: rango', () => {
  it('ofrece todos los rangos y avisa del elegido', () => {
    const { props } = renderChart();
    const group = screen.getByRole('radiogroup', { name: 'Rango del gráfico' });
    expect(group.querySelectorAll('input')).toHaveLength(7);
    expect(screen.getByRole('radio', { name: '1 año' })).toHaveProperty('checked', true);

    fireEvent.click(screen.getByRole('radio', { name: '5 años' }));
    expect(props.onRangeChange).toHaveBeenCalledWith('5Y');
    fireEvent.click(screen.getByRole('radio', { name: 'todo el historial' }));
    expect(props.onRangeChange).toHaveBeenCalledWith('MAX');
  });
});

describe('ValueChart: ancho', () => {
  it('el selector de rango se puede partir en dos filas en vez de desbordar la pantalla de 320 px', () => {
    renderChart();
    const group = screen.getByRole('radiogroup', { name: 'Rango del gráfico' });
    expect(group.className).toContain('max-w-full');
    expect(group.className).toContain('flex-wrap');
  });
});

describe('ValueChart: sin gráfico', () => {
  it('sin historial lo dice y no crea el gráfico', () => {
    renderChart({ points: [] });
    expect(charts).toHaveLength(0);
    expect(screen.getByText(/Todavía no hay historial en este rango/)).toBeTruthy();
    expect(screen.getByTestId('legend-value').textContent).toBe('Sin dato');
  });

  it('con puntos pero sin ninguna cifra dice que faltan precios, no dibuja ceros', () => {
    renderChart({
      points: [
        { date: '2026-12-01', value: null, netContributed: null },
        { date: '2026-12-02', value: null, netContributed: null },
      ],
    });
    expect(charts).toHaveLength(0);
    expect(screen.getByText(/faltan precios o tipos de cambio/)).toBeTruthy();
  });

  it('mientras llega la primera serie, un esqueleto', () => {
    renderChart({ points: null, loading: true });
    expect(screen.getByText('Cargando el gráfico…')).toBeTruthy();
    expect(charts).toHaveLength(0);
  });

  it('si falla, lo dice y ofrece reintentar', () => {
    const { props } = renderChart({ points: null, failed: true });
    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar el historial.');
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(props.onRetry).toHaveBeenCalled();
  });

  it('al cambiar de rango con datos anteriores los deja a media opacidad en vez de vaciar el gráfico', () => {
    renderChart({ loading: true });
    expect(charts).toHaveLength(1);
    expect(screen.getByRole('img').className).toContain('opacity-50');
  });

  it('pasa de vacío a dibujar cuando llegan los datos', () => {
    const { update } = renderChart({ points: [] });
    expect(charts).toHaveLength(0);
    update({ points: makeHistory().points });
    expect(charts).toHaveLength(1);
    expect(lines()).toHaveLength(2);
  });
});
