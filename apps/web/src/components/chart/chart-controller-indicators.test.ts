// @vitest-environment jsdom
import { macd, rsi, sma } from '@invertir/indicators';
import type { Candle } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartController, type ChartSnapshot } from './chart-controller';
import {
  FALLBACK_THEME,
  SERIES_PALETTE_DARK,
  SERIES_PALETTE_LIGHT,
  type ChartTheme,
} from './lib/colors';
import { defaultParams } from './lib/indicators/definitions';
import type { IndicatorInstance, IndicatorKind } from './lib/indicators/types';
import { syntheticCandles, utc } from './lib/test-helpers';
import { lastChart, resetCharts, type FakeChart, type FakeSeries } from './lightweight-charts-mock';

vi.mock('lightweight-charts', async () => (await import('./lightweight-charts-mock')).mock);

const START = utc(2026, 1, 5);
const DAY = 86_400;
const CANDLES: Candle[] = syntheticCandles(150, START, DAY);
const CLOSES = CANDLES.map((candle) => candle.close);
const LAST_TIME = CANDLES[CANDLES.length - 1]?.time ?? 0;

let snapshots: ChartSnapshot[];

function create(theme: ChartTheme = FALLBACK_THEME) {
  const controller = new ChartController(document.createElement('div'), {
    onSnapshot: (snapshot) => snapshots.push(snapshot),
    timeZone: 'America/Mexico_City',
  });
  controller.setTheme(theme);
  return { controller, chart: lastChart() };
}

const instance = (
  kind: IndicatorKind,
  slot = 0,
  params: Record<string, number> = { ...defaultParams(kind) },
  n = 1,
): IndicatorInstance => ({ id: `${kind}-${n}`, kind, params, slot });

const live = (chart: FakeChart, kind: string, pane?: number): FakeSeries[] =>
  chart.live(kind).filter((series) => pane === undefined || series.paneIndex === pane);

const values = (series: FakeSeries | undefined) => series?.data.map((row) => row.value ?? null);
const lastSnapshot = () => snapshots[snapshots.length - 1] as ChartSnapshot;

beforeEach(() => {
  resetCharts();
  snapshots = [];
});

describe('indicadores superpuestos', () => {
  it('una SMA va en el panel del precio, con huecos al arrancar y sus valores después', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 20 })]);
    controller.setData(CANDLES, '1d');

    const [series] = live(chart, 'Line', 0);
    expect(series?.data).toHaveLength(CANDLES.length);
    // Los primeros 19 puntos son huecos: solo `time`, nunca un 0.
    for (const row of series?.data.slice(0, 19) ?? []) expect(Object.keys(row)).toEqual(['time']);
    expect(values(series)?.slice(19)).toEqual(sma(CLOSES, 20).slice(19));
    expect(series?.data[0]?.time).toBe(CANDLES[0]?.time);
  });

  it('el color sale de la paleta del tema, por su posición, y el de otra instancia es distinto', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0), instance('sma', 3, { period: 50 }, 2)]);
    controller.setData(CANDLES, '1d');

    const [first, second] = live(chart, 'Line', 0);
    expect(first?.options.color).toBe(SERIES_PALETTE_LIGHT[0]);
    expect(second?.options.color).toBe(SERIES_PALETTE_LIGHT[3]);
  });

  it('con el tema oscuro usa la paleta oscura', () => {
    const { controller, chart } = create({
      ...FALLBACK_THEME,
      dark: true,
      palette: SERIES_PALETTE_DARK,
    });
    controller.setIndicators([instance('ema', 2)]);
    controller.setData(CANDLES, '1d');

    expect(live(chart, 'Line', 0)[0]?.options.color).toBe(SERIES_PALETTE_DARK[2]);
  });

  it('varias instancias del mismo tipo (SMA 20 y SMA 50) son series distintas con sus valores', () => {
    const { controller, chart } = create();
    controller.setIndicators([
      instance('sma', 0, { period: 20 }, 1),
      instance('sma', 1, { period: 50 }, 2),
    ]);
    controller.setData(CANDLES, '1d');

    const [a, b] = live(chart, 'Line', 0);
    expect(values(a)?.[30]).toBeCloseTo(sma(CLOSES, 20)[30] ?? Number.NaN, 10);
    expect(values(b)?.[30]).toBeNull();
    expect(values(b)?.[60]).toBeCloseTo(sma(CLOSES, 50)[60] ?? Number.NaN, 10);
  });

  it('las bandas de Bollinger son tres series (la media, discontinua) y el SAR, puntos sin línea', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('bollinger', 0), instance('psar', 1)]);
    controller.setData(CANDLES, '1d');

    const lines = live(chart, 'Line', 0);
    expect(lines).toHaveLength(4);
    expect(lines.slice(0, 3).map((series) => series.options.lineStyle)).toEqual([0, 2, 0]);
    expect(lines[3]?.options).toMatchObject({ lineVisible: false, pointMarkersVisible: true });
  });

  it('un superpuesto usa el formato de precio del instrumento y no marca el último valor', () => {
    const { controller, chart } = create();
    controller.setInstrument({ symbol: 'AAPL', type: 'stock' });
    controller.setIndicators([instance('sma')]);
    controller.setData(CANDLES, '1d');

    const options = live(chart, 'Line', 0)[0]?.options;
    expect(options?.lastValueVisible).toBe(false);
    const format = options?.priceFormat as { formatter: (v: number) => string };
    expect(format.formatter(1234.5)).toBe('1,234.50');
  });
});

describe('indicadores con panel propio', () => {
  it('el RSI va en su panel (sin volumen, el 1) con las líneas de 30 y 70 y el eje de 0 a 100', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('rsi', 0)]);
    controller.setData(
      CANDLES.map((candle) => ({ ...candle, volume: 0 })),
      '1d',
    );

    const [series] = live(chart, 'Line', 1);
    expect(values(series)?.slice(14)).toEqual(rsi(CLOSES, 14).slice(14));
    expect(series?.priceLines.map((line) => line.price)).toEqual([30, 70]);
    const range = (series?.options.autoscaleInfoProvider as () => unknown)();
    expect(range).toEqual({ priceRange: { minValue: 0, maxValue: 100 } });
    // Muestra su último valor en el eje.
    expect(series?.options.lastValueVisible).toBe(true);
  });

  it('con volumen, el volumen es el panel 1 y el primer indicador el 2, luego el 3…', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('rsi', 0), instance('atr', 1), instance('obv', 2)]);
    controller.setData(CANDLES, '1d');

    expect(live(chart, 'Histogram')[0]?.paneIndex).toBe(1);
    expect(live(chart, 'Line', 2)).toHaveLength(1);
    expect(live(chart, 'Line', 3)).toHaveLength(1);
    expect(live(chart, 'Line', 4)).toHaveLength(1);
    expect(live(chart, 'Line', 0)).toHaveLength(0);
  });

  it('sin volumen (divisas) los paneles empiezan en el 1', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('rsi', 0), instance('atr', 1)]);
    controller.setData(
      CANDLES.map((candle) => ({ ...candle, volume: 0 })),
      '1d',
    );

    expect(live(chart, 'Histogram')).toHaveLength(0);
    expect(live(chart, 'Line', 1)).toHaveLength(1);
    expect(live(chart, 'Line', 2)).toHaveLength(1);
  });

  it('el precio sigue siendo el protagonista: pesa 4, el volumen 1 y cada indicador 1,15', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('rsi', 0), instance('macd', 1)]);
    controller.setData(CANDLES, '1d');

    expect([...chart.stretchFactors.entries()]).toEqual([
      [0, 4],
      [1, 1],
      [2, 1.15],
      [3, 1.15],
    ]);
  });

  it('el MACD son tres series en el mismo panel: histograma coloreado, línea y señal', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('macd', 0)]);
    controller.setData(
      CANDLES.map((candle) => ({ ...candle, volume: 0 })),
      '1d',
    );

    const histogram = live(chart, 'Histogram', 1)[0];
    const [line, signal] = live(chart, 'Line', 1);
    const result = macd(CLOSES, 12, 26, 9);

    expect(values(line)).toEqual(result.macd.map((v) => v));
    expect(values(signal)).toEqual(result.signal);
    expect(values(histogram)).toEqual(result.histogram);
    const colored = histogram?.data.filter((row) => row.value !== undefined) ?? [];
    expect(colored.length).toBeGreaterThan(0);
    for (const row of colored) expect(String(row.color)).toMatch(/^rgba\(/);
    expect(signal?.options.color).not.toBe(line?.options.color);
  });

  it('el estocástico lleva las líneas de 20 y 80 y %K y %D con colores distintos', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('stochastic', 0)]);
    controller.setData(
      CANDLES.map((candle) => ({ ...candle, volume: 0 })),
      '1d',
    );

    const [k, d] = live(chart, 'Line', 1);
    expect(k?.priceLines.map((line) => line.price)).toEqual([20, 80]);
    expect(d?.priceLines).toEqual([]);
    expect(k?.options.color).not.toBe(d?.options.color);
  });

  it('cada panel lleva sus líneas de referencia', () => {
    const { controller, chart } = create();
    controller.setIndicators([
      instance('cci', 0),
      instance('williamsr', 1),
      instance('roc', 2),
      instance('uo', 3),
    ]);
    controller.setData(
      CANDLES.map((candle) => ({ ...candle, volume: 0 })),
      '1d',
    );

    const refs = [1, 2, 3, 4].map((pane) =>
      live(chart, 'Line', pane)[0]?.priceLines.map((l) => l.price),
    );
    expect(refs).toEqual([[-100, 100], [-20, -80], [0], [30, 70]]);
  });

  it('ADX con +DI y -DI, y Bull/Bear Power como dos histogramas', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('adx', 0), instance('bbp', 1)]);
    controller.setData(
      CANDLES.map((candle) => ({ ...candle, volume: 0 })),
      '1d',
    );

    expect(live(chart, 'Line', 1)).toHaveLength(3);
    expect(live(chart, 'Histogram', 2)).toHaveLength(2);
  });
});

describe('escala de los paneles', () => {
  it('un panel de indicador usa márgenes ajustados, y más tensos si su eje es fijo (0 a 100)', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('rsi', 0), instance('atr', 1)]);
    controller.setData(
      CANDLES.map((candle) => ({ ...candle, volume: 0 })),
      '1d',
    );

    expect(live(chart, 'Line', 1)[0]?.priceScaleOptions).toEqual({
      scaleMargins: { top: 0.06, bottom: 0.06 },
    });
    expect(live(chart, 'Line', 2)[0]?.priceScaleOptions).toEqual({
      scaleMargins: { top: 0.12, bottom: 0.12 },
    });
  });

  it('los superpuestos no tocan la escala del precio', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma')]);
    controller.setData(CANDLES, '1d');

    expect(live(chart, 'Line', 0)[0]?.priceScaleOptions).toEqual({});
  });
});

describe('cambios en los indicadores', () => {
  it('cambiar la lista quita las series anteriores y crea las nuevas', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma'), instance('rsi', 1)]);
    controller.setData(CANDLES, '1d');
    const before = chart.series.filter((series) => !series.removed && series.kind === 'Line');

    controller.setIndicators([instance('ema', 2)]);

    expect(before.every((series) => series.removed)).toBe(true);
    expect(live(chart, 'Line', 0)).toHaveLength(1);
    expect(live(chart, 'Line', 2)).toHaveLength(0);
  });

  it('quitar todos deja solo el precio y el volumen, que sigue en su panel', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('rsi', 0), instance('macd', 1)]);
    controller.setData(CANDLES, '1d');

    controller.setIndicators([]);

    expect(live(chart, 'Line')).toHaveLength(0);
    expect(live(chart, 'Histogram')).toHaveLength(1);
    expect(live(chart, 'Histogram')[0]?.paneIndex).toBe(1);
    expect(lastSnapshot().indicatorValues).toEqual({});
  });

  it('las instancias se pueden poner antes de que lleguen las velas', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma')]);
    expect(live(chart, 'Line')).toHaveLength(0);

    controller.setData(CANDLES, '1d');

    expect(live(chart, 'Line', 0)).toHaveLength(1);
  });

  it('cambiar de tipo de gráfico vuelve a crear los superpuestos DESPUÉS del precio (quedan encima)', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma')]);
    controller.setData(CANDLES, '1d');

    controller.setChartType('line');

    const main = live(chart, 'Line', 0).find(
      (series) => series.options.color !== SERIES_PALETTE_LIGHT[0],
    );
    const overlay = live(chart, 'Line', 0).find(
      (series) => series.options.color === SERIES_PALETTE_LIGHT[0],
    );
    expect(main).toBeDefined();
    expect(chart.series.indexOf(overlay as FakeSeries)).toBeGreaterThan(
      chart.series.indexOf(main as FakeSeries),
    );
    expect(values(overlay)?.[40]).toBeCloseTo(sma(CLOSES, 20)[40] ?? Number.NaN, 10);
  });

  it('un cambio de tema recolorea los indicadores', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 1)]);
    controller.setData(CANDLES, '1d');
    expect(live(chart, 'Line', 0)[0]?.options.color).toBe(SERIES_PALETTE_LIGHT[1]);

    controller.setTheme({ ...FALLBACK_THEME, dark: true, palette: SERIES_PALETTE_DARK });

    expect(live(chart, 'Line', 0)[0]?.options.color).toBe(SERIES_PALETTE_DARK[1]);
    expect(lastSnapshot().indicatorColors['sma-1']).toBe(SERIES_PALETTE_DARK[1]);
  });
});

describe('Heikin-Ashi', () => {
  it('los indicadores se calculan con las velas reales, no con las de Heikin-Ashi', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 20 })]);
    controller.setData(CANDLES, '1d');
    const before = values(live(chart, 'Line', 0)[0]);

    controller.setChartType('heikin-ashi');

    const after = values(live(chart, 'Line', 0)[0]);
    expect(after).toEqual(before);
    expect(after?.[60]).toBeCloseTo(sma(CLOSES, 20)[60] ?? Number.NaN, 10);
    // Y las velas que se dibujan sí son HA: su cierre difiere del real.
    const candles = live(chart, 'Candlestick')[0];
    expect(candles?.data[60]?.close).not.toBeCloseTo(CLOSES[60] ?? 0, 6);
  });

  it('en vivo, con Heikin-Ashi, el indicador sigue la vela real', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 5 })]);
    controller.setData(CANDLES, '1d');
    controller.setChartType('heikin-ashi');
    const series = live(chart, 'Line', 0)[0];
    series?.update.mockClear();

    controller.applyQuote({
      price: 500,
      updatedAt: new Date((LAST_TIME + 3600) * 1000).toISOString(),
    });

    const merged = [...CLOSES.slice(0, -1), 500];
    expect(series?.update).toHaveBeenCalledTimes(1);
    expect(series?.update.mock.calls[0]?.[0].value).toBeCloseTo(
      sma(merged, 5).at(-1) ?? Number.NaN,
      10,
    );
  });
});

describe('en vivo', () => {
  it('una cotización recalcula el indicador y envía solo la última vela con update', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 10 })]);
    controller.setData(CANDLES, '1d');
    const [series] = live(chart, 'Line', 0);
    series?.setData.mockClear();

    const applied = controller.applyQuote({
      price: 300,
      updatedAt: new Date((LAST_TIME + 3600) * 1000).toISOString(),
    });

    expect(applied).toBe(true);
    expect(series?.setData).not.toHaveBeenCalled();
    expect(series?.update).toHaveBeenCalledTimes(1);
    const expected = sma([...CLOSES.slice(0, -1), 300], 10).at(-1);
    expect(series?.update.mock.calls[0]?.[0]).toEqual({ time: LAST_TIME, value: expected });
    expect(series?.data.at(-1)?.value).toBeCloseTo(expected ?? Number.NaN, 10);
    expect(series?.data).toHaveLength(CANDLES.length);
  });

  it('también actualiza los de panel (RSI) y el histograma del MACD', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('rsi', 0), instance('macd', 1)]);
    controller.setData(
      CANDLES.map((candle) => ({ ...candle, volume: 0 })),
      '1d',
    );
    const rsiSeries = live(chart, 'Line', 1)[0];
    const histogram = live(chart, 'Histogram', 2)[0];

    controller.applyQuote({
      price: 10,
      updatedAt: new Date((LAST_TIME + 60) * 1000).toISOString(),
    });

    const closes = [...CLOSES.slice(0, -1), 10];
    expect(rsiSeries?.update.mock.calls.at(-1)?.[0].value).toBeCloseTo(
      rsi(closes, 14).at(-1) ?? Number.NaN,
      8,
    );
    expect(histogram?.update.mock.calls.at(-1)?.[0].value).toBeCloseTo(
      macd(closes, 12, 26, 9).histogram.at(-1) ?? Number.NaN,
      8,
    );
    expect(String(histogram?.update.mock.calls.at(-1)?.[0].color)).toMatch(/^rgba\(/);
  });

  it('una vela nueva (refresco de 60 s) añade un punto a cada indicador con update', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 10 }), instance('rsi', 1)]);
    controller.setData(CANDLES, '1d');
    const [overlay] = live(chart, 'Line', 0);
    const [panel] = live(chart, 'Line', 2);
    const next: Candle = {
      time: LAST_TIME + DAY,
      open: 100,
      high: 110,
      low: 95,
      close: 105,
      volume: 5000,
    };

    controller.applyCandles([CANDLES[CANDLES.length - 1] as Candle, next]);

    expect(overlay?.data).toHaveLength(CANDLES.length + 1);
    expect(panel?.data).toHaveLength(CANDLES.length + 1);
    expect(overlay?.data.at(-1)?.time).toBe(next.time);
    expect(overlay?.data.at(-1)?.value).toBeCloseTo(
      sma([...CLOSES, 105], 10).at(-1) ?? Number.NaN,
      10,
    );
  });

  it('corregir una vela anterior (cerca del final) la actualiza con historicalUpdate', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 3 })]);
    controller.setData(CANDLES, '1d');
    const [series] = live(chart, 'Line', 0);
    series?.update.mockClear();
    const corrected = { ...(CANDLES[CANDLES.length - 3] as Candle), close: 400 };

    controller.applyCandles([corrected]);

    const closes = CLOSES.map((close, i) => (i === CLOSES.length - 3 ? 400 : close));
    const expected = sma(closes, 3);
    // La corrección afecta a la vela y a las 2 siguientes (media de 3).
    // Las dos primeras son anteriores a la última vela ya dibujada; la última, no.
    expect(series?.update.mock.calls.map((call) => call[1])).toEqual([true, true, undefined]);
    expect(series?.data.slice(-3).map((row) => row.value)).toEqual(expected.slice(-3));
  });

  it('una corrección lejana (más de 8 velas atrás) reenvía la serie entera', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 3 })]);
    controller.setData(CANDLES, '1d');
    const [series] = live(chart, 'Line', 0);
    series?.setData.mockClear();

    controller.applyCandles([{ ...(CANDLES[100] as Candle), close: 400 }]);

    expect(series?.setData).toHaveBeenCalledTimes(1);
    expect(series?.data[100]?.value).toBeCloseTo(
      sma(
        CLOSES.map((close, i) => (i === 100 ? 400 : close)),
        3,
      )[100] ?? Number.NaN,
      10,
    );
  });
});

describe('leyenda de indicadores', () => {
  it('por defecto da el valor de cada línea en la última vela, con el color de cada indicador', () => {
    const { controller } = create();
    controller.setIndicators([instance('sma', 0, { period: 20 }), instance('macd', 4)]);
    controller.setData(CANDLES, '1d');

    const { indicatorValues, indicatorColors } = lastSnapshot();
    expect(indicatorValues['sma-1']).toEqual([
      { key: 'value', label: '', value: sma(CLOSES, 20).at(-1) },
    ]);
    const result = macd(CLOSES, 12, 26, 9);
    expect(indicatorValues['macd-1']).toEqual([
      { key: 'histogram', label: 'Hist.', value: result.histogram.at(-1) },
      { key: 'macd', label: 'MACD', value: result.macd.at(-1) },
      { key: 'signal', label: 'Señal', value: result.signal.at(-1) },
    ]);
    expect(indicatorColors).toEqual({
      'sma-1': SERIES_PALETTE_LIGHT[0],
      'macd-1': SERIES_PALETTE_LIGHT[4],
    });
  });

  it('al mover el cursor da los valores de la vela de debajo, y al salir vuelve a la última', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 20 })]);
    controller.setData(CANDLES, '1d');

    chart.moveCrosshair(CANDLES[80]?.time ?? 0);
    expect(lastSnapshot().indicatorValues['sma-1']?.[0]?.value).toBeCloseTo(
      sma(CLOSES, 20)[80] ?? Number.NaN,
      10,
    );

    chart.moveCrosshair(null);
    expect(lastSnapshot().indicatorValues['sma-1']?.[0]?.value).toBeCloseTo(
      sma(CLOSES, 20).at(-1) ?? Number.NaN,
      10,
    );
  });

  it('en el arranque del indicador (sin datos) el valor es null', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 20 })]);
    controller.setData(CANDLES, '1d');

    chart.moveCrosshair(CANDLES[3]?.time ?? 0);

    expect(lastSnapshot().indicatorValues['sma-1']?.[0]?.value).toBeNull();
  });
});

describe('VWAP', () => {
  const intraday: Candle[] = syntheticCandles(200, utc(2026, 3, 2, 14, 30), 300);

  it('en intradía se dibuja', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('vwap', 0)]);
    controller.setData(intraday, '5m');

    expect(live(chart, 'Line', 0)).toHaveLength(1);
    expect(lastSnapshot().indicatorValues['vwap-1']?.[0]?.value).not.toBeNull();
  });

  it('con velas diarias no hay serie ni valores, y al volver a intradía reaparece', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('vwap', 0)]);
    controller.setData(CANDLES, '1d');

    expect(live(chart, 'Line', 0)).toHaveLength(0);
    expect(lastSnapshot().indicatorValues['vwap-1']).toEqual([]);

    controller.setData(intraday, '5m');
    expect(live(chart, 'Line', 0)).toHaveLength(1);
  });
});

describe('calentamiento: parte visible', () => {
  it('sin calentamiento encuadra todas las velas', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '1d');

    expect(chart.fitContent).toHaveBeenCalled();
    expect(chart.visibleLogicalRange).toBeNull();
  });

  it('con calentamiento enseña desde la primera vela visible, dejando las anteriores fuera de la vista', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 50 })]);
    controller.setData(CANDLES, '1d', 60);

    expect(chart.visibleLogicalRange).toEqual({ from: 59.5, to: CANDLES.length - 1 + 4 });
    expect(chart.fitContent).not.toHaveBeenCalled();
    // Las velas de calentamiento están en la serie: se puede desplazar para verlas.
    expect(live(chart, 'Candlestick')[0]?.data).toHaveLength(CANDLES.length);
  });

  it('el indicador ya es válido en la primera vela visible', () => {
    const { controller, chart } = create();
    controller.setIndicators([instance('sma', 0, { period: 50 })]);
    controller.setData(CANDLES, '1d', 60);

    expect(values(live(chart, 'Line', 0)[0])?.[60]).not.toBeNull();
  });

  it('una posición visible mayor que las velas o 0 encuadra todo', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '1d', 0);
    expect(chart.fitContent).toHaveBeenCalledTimes(1);
  });
});
