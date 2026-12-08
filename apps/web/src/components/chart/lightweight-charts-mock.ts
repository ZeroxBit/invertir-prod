import { vi, type Mock } from 'vitest';

/*
 * Doble de `lightweight-charts` para los tests (jsdom no tiene canvas). Imita lo justo de la
 * librería, incluidas sus reglas: los datos deben ir en orden estrictamente ascendente, `update`
 * no acepta una vela anterior a la última salvo con `historicalUpdate` y un panel sin series
 * desaparece (los demás se renumeran).
 *
 * Uso: `vi.mock('lightweight-charts', async () => (await import('./lightweight-charts-mock')).mock)`.
 */

export interface FakeRow {
  time: number;
  [field: string]: unknown;
}

export interface FakePriceLine {
  price: number;
  [option: string]: unknown;
}

export interface FakeSeries {
  /** `'Candlestick'`, `'Bar'`, `'Line'`, `'Area'` o `'Histogram'`. */
  kind: string;
  options: Record<string, unknown>;
  /** Panel donde está la serie (se renumera si desaparece uno anterior). */
  paneIndex: number;
  removed: boolean;
  data: FakeRow[];
  priceLines: FakePriceLine[];
  /** Opciones aplicadas a la escala de precio de la serie con `priceScale().applyOptions`. */
  priceScaleOptions: Record<string, unknown>;
  priceScale: () => { applyOptions: (options: Record<string, unknown>) => void };
  createPriceLine: Mock<(options: FakePriceLine) => FakePriceLine>;
  removePriceLine: Mock<(line: FakePriceLine) => void>;
  setData: Mock<(rows: FakeRow[]) => void>;
  update: Mock<(row: FakeRow, historical?: boolean) => void>;
  applyOptions: Mock<(options: Record<string, unknown>) => void>;
}

export interface FakeChart {
  container: HTMLElement;
  options: Record<string, unknown>;
  series: FakeSeries[];
  stretchFactors: Map<number, number>;
  removed: boolean;
  timeScaleOptions: Record<string, unknown>;
  /** Último rango lógico visible pedido con `setVisibleLogicalRange`. */
  visibleLogicalRange: { from: number; to: number } | null;
  /** Rango de tiempo visible: el que se pide con `setVisibleRange` (o el que pone un test). */
  visibleRange: { from: number; to: number } | null;
  fitContent: Mock<() => void>;
  applyOptions: Mock<(options: Record<string, unknown>) => void>;
  remove: Mock<() => void>;
  crosshairHandlers: Array<(param: unknown) => void>;
  /** Simula el movimiento del cursor: `time` en el eje, o `null` si sale del gráfico. */
  moveCrosshair(time: number | null): void;
  /** Series vivas de un tipo. */
  live(kind: string): FakeSeries[];
}

/** Gráficos creados desde el último {@link resetCharts}. */
export const charts: FakeChart[] = [];

export function resetCharts(): void {
  charts.length = 0;
}

/** El último gráfico creado. */
export function lastChart(): FakeChart {
  const chart = charts[charts.length - 1];
  if (!chart) throw new Error('No se creó ningún gráfico');
  return chart;
}

function makeSeries(kind: string, options: Record<string, unknown>, paneIndex: number): FakeSeries {
  const series: FakeSeries = {
    kind,
    options: { ...options },
    paneIndex,
    removed: false,
    data: [],
    priceLines: [],
    priceScaleOptions: {},
    priceScale: () => ({
      applyOptions: (options: Record<string, unknown>) => {
        series.priceScaleOptions = { ...series.priceScaleOptions, ...options };
      },
    }),
    createPriceLine: vi.fn((options: FakePriceLine) => {
      series.priceLines.push(options);
      return options;
    }),
    removePriceLine: vi.fn((line: FakePriceLine) => {
      series.priceLines = series.priceLines.filter((item) => item !== line);
    }),
    setData: vi.fn((rows: FakeRow[]) => {
      rows.forEach((row, index) => {
        const previous = rows[index - 1];
        if (previous && row.time <= previous.time) {
          throw new Error(
            `Los datos deben ir en orden ascendente (${previous.time} y ${row.time})`,
          );
        }
      });
      series.data = [...rows];
    }),
    update: vi.fn((row: FakeRow, historical?: boolean) => {
      const last = series.data[series.data.length - 1];
      if (!last || row.time > last.time) {
        series.data.push(row);
      } else if (row.time === last.time) {
        series.data[series.data.length - 1] = row;
      } else if (historical) {
        const at = series.data.findIndex((item) => item.time === row.time);
        if (at < 0) throw new Error(`No existe una vela en ${row.time}`);
        series.data[at] = row;
      } else {
        throw new Error('Cannot update oldest data');
      }
    }),
    applyOptions: vi.fn((patch: Record<string, unknown>) => {
      series.options = { ...series.options, ...patch };
    }),
  };
  return series;
}

function makeChart(container: HTMLElement, options: Record<string, unknown>): FakeChart {
  const chart: FakeChart = {
    container,
    options,
    series: [],
    stretchFactors: new Map(),
    removed: false,
    timeScaleOptions: {},
    visibleLogicalRange: null,
    visibleRange: null,
    fitContent: vi.fn(),
    applyOptions: vi.fn(),
    remove: vi.fn(() => {
      chart.removed = true;
    }),
    crosshairHandlers: [],
    moveCrosshair(time) {
      for (const handler of chart.crosshairHandlers) {
        handler(time === null ? {} : { time, point: { x: 1, y: 1 }, seriesData: new Map() });
      }
    },
    live: (kind) => chart.series.filter((series) => series.kind === kind && !series.removed),
  };
  chart.applyOptions.mockImplementation((patch: Record<string, unknown>) => {
    chart.options = { ...chart.options, ...patch };
  });
  return chart;
}

function createChart(container: HTMLElement, options: Record<string, unknown> = {}) {
  const chart = makeChart(container, options);
  charts.push(chart);

  const livePanes = () =>
    [...new Set(chart.series.filter((s) => !s.removed).map((s) => s.paneIndex))].sort(
      (a, b) => a - b,
    );

  return Object.assign(chart, {
    addSeries: vi.fn(
      (definition: { kind: string }, seriesOptions: Record<string, unknown> = {}, pane = 0) => {
        const series = makeSeries(definition.kind, seriesOptions, pane);
        chart.series.push(series);
        return series;
      },
    ),
    removeSeries: vi.fn((series: FakeSeries) => {
      series.removed = true;
      const stillUsed = chart.series.some((s) => !s.removed && s.paneIndex === series.paneIndex);
      if (stillUsed) return;
      // Un panel vacío desaparece y los siguientes suben un puesto.
      for (const other of chart.series) {
        if (!other.removed && other.paneIndex > series.paneIndex) other.paneIndex -= 1;
      }
    }),
    timeScale: () => ({
      fitContent: chart.fitContent,
      setVisibleLogicalRange: (range: { from: number; to: number }) => {
        chart.visibleLogicalRange = range;
      },
      getVisibleRange: () => chart.visibleRange,
      setVisibleRange: (range: { from: number; to: number }) => {
        chart.visibleRange = range;
      },
      applyOptions: (patch: Record<string, unknown>) => {
        chart.timeScaleOptions = { ...chart.timeScaleOptions, ...patch };
      },
    }),
    panes: () =>
      livePanes().map((index) => ({
        setStretchFactor: (factor: number) => chart.stretchFactors.set(index, factor),
      })),
    subscribeCrosshairMove: vi.fn((handler: (param: unknown) => void) => {
      chart.crosshairHandlers.push(handler);
    }),
    unsubscribeCrosshairMove: vi.fn((handler: (param: unknown) => void) => {
      chart.crosshairHandlers = chart.crosshairHandlers.filter((item) => item !== handler);
    }),
  });
}

/** El módulo simulado completo (lo que `vi.mock('lightweight-charts')` devuelve). */
export const mock = {
  createChart: vi.fn(createChart),
  CandlestickSeries: { kind: 'Candlestick' },
  BarSeries: { kind: 'Bar' },
  LineSeries: { kind: 'Line' },
  AreaSeries: { kind: 'Area' },
  HistogramSeries: { kind: 'Histogram' },
  ColorType: { Solid: 'solid', VerticalGradient: 'gradient' },
  CrosshairMode: { Normal: 0, Magnet: 1 },
  LineType: { Simple: 0, WithSteps: 1, Curved: 2 },
  LineStyle: { Solid: 0, Dotted: 1, Dashed: 2, LargeDashed: 3, SparseDotted: 4 },
};
