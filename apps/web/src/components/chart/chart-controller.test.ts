// @vitest-environment jsdom
import type { Candle } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartController, type ChartSnapshot } from './chart-controller';
import { FALLBACK_THEME, type ChartTheme } from './lib/colors';
import { heikinAshi } from './lib/heikin-ashi';
import { makeCandle, utc } from './lib/test-helpers';
import { lastChart, resetCharts, type FakeChart } from './lightweight-charts-mock';

vi.mock('lightweight-charts', async () => (await import('./lightweight-charts-mock')).mock);

const ZONE = 'America/Mexico_City';
const THEME: ChartTheme = {
  ...FALLBACK_THEME,
  up: '#00aa00',
  down: '#aa0000',
  accent: '#0000aa',
};

const at = (minute: number) => utc(2026, 12, 1, 14, minute); // 14:30Z = 8:30 en Ciudad de México
const local = (minute: number) => utc(2026, 12, 1, 8, minute);

const CANDLES: Candle[] = [
  makeCandle(at(30), { open: 100, high: 102, low: 99, close: 101, volume: 1000 }),
  makeCandle(at(35), { open: 101, high: 103, low: 100, close: 100.5, volume: 2000 }),
  makeCandle(at(40), { open: 100.5, high: 101, low: 99.5, close: 100.8, volume: 1500 }),
];

const quoteAt = (minute: number, price: number) => ({
  price,
  updatedAt: new Date(at(minute) * 1000).toISOString(),
});

let snapshots: ChartSnapshot[];

function create(): { controller: ChartController; chart: FakeChart } {
  const controller = new ChartController(document.createElement('div'), {
    onSnapshot: (snapshot) => snapshots.push(snapshot),
    timeZone: ZONE,
  });
  controller.setTheme(THEME);
  return { controller, chart: lastChart() };
}

const lastSnapshot = () => snapshots[snapshots.length - 1] as ChartSnapshot;

beforeEach(() => {
  resetCharts();
  snapshots = [];
});

describe('creación', () => {
  it('crea el gráfico con ejes en es-MX, fondo transparente y la atribución de TradingView', () => {
    const { chart } = create();

    expect(chart.options).toMatchObject({
      autoSize: true,
      localization: { locale: 'es-MX' },
      layout: { attributionLogo: true, background: { color: 'transparent' } },
      handleScroll: { vertTouchDrag: false },
    });
  });

  it('colorea con los tokens del tema y lo actualiza al cambiar', () => {
    const { controller, chart } = create();
    const [candles] = chart.live('Candlestick');
    expect(candles?.options).toMatchObject({ upColor: '#00aa00', downColor: '#aa0000' });

    controller.setTheme({ ...THEME, up: '#33ff33', down: '#ff3333', text: '#eeeeee' });

    expect(candles?.options).toMatchObject({ upColor: '#33ff33', downColor: '#ff3333' });
    expect(chart.options).toMatchObject({ layout: { textColor: '#eeeeee' } });
  });

  it('dispose quita el gráfico y deja de escuchar el cursor; después todo es inofensivo', () => {
    const { controller, chart } = create();

    controller.dispose();

    expect(chart.removed).toBe(true);
    expect(chart.crosshairHandlers).toHaveLength(0);
    expect(() => {
      controller.setData(CANDLES, '5m');
      controller.applyQuote(quoteAt(41, 101));
      controller.applyCandles(CANDLES);
      controller.setChartType('line');
      controller.dispose();
    }).not.toThrow();
    expect(chart.remove).toHaveBeenCalledTimes(1);
  });
});

describe('setData', () => {
  it('dibuja las velas intradía en la hora de la zona del navegador', () => {
    const { controller, chart } = create();

    controller.setData(CANDLES, '5m');

    const [series] = chart.live('Candlestick');
    expect(series?.data.map((row) => row.time)).toEqual([local(30), local(35), local(40)]);
    expect(series?.data[0]).toEqual({ time: local(30), open: 100, high: 102, low: 99, close: 101 });
    expect(chart.timeScaleOptions).toMatchObject({ timeVisible: true });
    expect(chart.fitContent).toHaveBeenCalled();
  });

  it('no desplaza las velas diarias, semanales ni mensuales', () => {
    const { controller, chart } = create();
    const days = [utc(2026, 11, 30), utc(2026, 12, 1)].map((time) => makeCandle(time));

    for (const interval of ['1d', '1w', '1M'] as const) {
      controller.setData(days, interval);
      expect(chart.live('Candlestick')[0]?.data.map((row) => row.time)).toEqual([
        utc(2026, 11, 30),
        utc(2026, 12, 1),
      ]);
    }
    expect(chart.timeScaleOptions).toMatchObject({ timeVisible: false });
  });

  it('añade un panel de volumen debajo, con color según suba o baje', () => {
    const { controller, chart } = create();

    controller.setData(CANDLES, '5m');

    const [volume] = chart.live('Histogram');
    expect(volume?.paneIndex).toBe(1);
    expect(chart.live('Candlestick')[0]?.paneIndex).toBe(0);
    expect(chart.stretchFactors.get(0)).toBeGreaterThan(chart.stretchFactors.get(1) ?? Infinity);
    expect(volume?.data).toEqual([
      { time: local(30), value: 1000, color: 'rgba(0, 170, 0, 0.5)' },
      { time: local(35), value: 2000, color: 'rgba(170, 0, 0, 0.5)' },
      { time: local(40), value: 1500, color: 'rgba(0, 170, 0, 0.5)' },
    ]);
    expect(lastSnapshot().hasVolume).toBe(true);
  });

  it('no crea el panel de volumen si todo el volumen es 0 y lo quita si se queda sin él', () => {
    const { controller, chart } = create();
    const noVolume = CANDLES.map((candle) => ({ ...candle, volume: 0 }));

    controller.setData(noVolume, '5m');
    expect(chart.live('Histogram')).toHaveLength(0);
    expect(lastSnapshot().hasVolume).toBe(false);

    controller.setData(CANDLES, '5m');
    expect(chart.live('Histogram')).toHaveLength(1);

    controller.setData(noVolume, '5m');
    expect(chart.live('Histogram')).toHaveLength(0);
  });

  it('con una lista vacía deja el gráfico en blanco y sin leyenda', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');

    controller.setData([], '5m');

    expect(chart.live('Candlestick')[0]?.data).toEqual([]);
    expect(lastSnapshot()).toMatchObject({ legend: null, first: null, last: null, count: 0 });
  });

  it('ajusta los decimales del eje al instrumento', () => {
    const { controller, chart } = create();
    controller.setInstrument({ symbol: 'EUR/USD', type: 'forex' });

    controller.setData([makeCandle(at(30), { close: 1.0854 })], '5m');

    const format = chart.live('Candlestick')[0]?.options.priceFormat as {
      formatter: (price: number) => string;
      minMove: number;
    };
    expect(format.formatter(1.0854)).toBe('1.08540');
    expect(format.minMove).toBeCloseTo(0.00001, 10);
  });
});

describe('tipos de gráfico', () => {
  it('línea y área dibujan los cierres', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');

    controller.setChartType('line');
    expect(chart.live('Candlestick')).toHaveLength(0);
    expect(chart.live('Line')[0]?.data).toEqual([
      { time: local(30), value: 101 },
      { time: local(35), value: 100.5 },
      { time: local(40), value: 100.8 },
    ]);
    expect(chart.live('Line')[0]?.options).toMatchObject({ color: '#0000aa' });

    controller.setChartType('area');
    expect(chart.live('Line')).toHaveLength(0);
    expect(chart.live('Area')[0]?.data.map((row) => row.value)).toEqual([101, 100.5, 100.8]);
  });

  it('barras dibujan OHLC con una serie de barras', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');

    controller.setChartType('bars');

    expect(chart.live('Bar')[0]?.data[1]).toEqual({
      time: local(35),
      open: 101,
      high: 103,
      low: 100,
      close: 100.5,
    });
  });

  it('cambiar de tipo conserva el panel de volumen en su sitio (no queda el de precio vacío)', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');

    controller.setChartType('line');

    expect(chart.live('Line')[0]?.paneIndex).toBe(0);
    expect(chart.live('Histogram')[0]?.paneIndex).toBe(1);
  });

  it('Heikin-Ashi dibuja las velas HA y el volumen sigue su color', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');

    controller.setChartType('heikin-ashi');

    const expected = heikinAshi(CANDLES);
    const [series] = chart.live('Candlestick');
    expect(series?.data).toEqual(
      expected.map(({ open, high, low, close }, index) => ({
        time: local(30 + index * 5),
        open,
        high,
        low,
        close,
      })),
    );
  });

  it('el mismo tipo no recrea la serie', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    const before = chart.series.length;

    controller.setChartType('candles');

    expect(chart.series).toHaveLength(before);
  });
});

describe('applyQuote (en vivo)', () => {
  it('funde la cotización con la última vela y la actualiza con update', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    const [series] = chart.live('Candlestick');

    expect(controller.applyQuote(quoteAt(42, 101.4))).toBe(true);

    expect(series?.update).toHaveBeenCalledTimes(1);
    expect(series?.update).toHaveBeenCalledWith(
      { time: local(40), open: 100.5, high: 101.4, low: 99.5, close: 101.4 },
      undefined,
    );
    expect(series?.data).toHaveLength(3);
    expect(lastSnapshot().last).toMatchObject({ close: 101.4, high: 101.4 });
  });

  it('actualiza también el volumen (color) y la línea en línea y área', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    controller.setChartType('line');

    controller.applyQuote(quoteAt(41, 99));

    expect(chart.live('Line')[0]?.update).toHaveBeenCalledWith(
      { time: local(40), value: 99 },
      undefined,
    );
    expect(chart.live('Histogram')[0]?.update).toHaveBeenCalledWith(
      { time: local(40), value: 1500, color: 'rgba(170, 0, 0, 0.5)' },
      undefined,
    );
  });

  it('con Heikin-Ashi recalcula la última vela HA a partir de la penúltima', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    controller.setChartType('heikin-ashi');
    const [series] = chart.live('Candlestick');

    controller.applyQuote(quoteAt(41, 102.5));

    const merged = { ...CANDLES[2]!, close: 102.5, high: 102.5 };
    const expected = heikinAshi([CANDLES[0]!, CANDLES[1]!, merged])[2]!;
    expect(series?.update).toHaveBeenCalledWith(
      {
        time: local(40),
        open: expected.open,
        high: expected.high,
        low: expected.low,
        close: expected.close,
      },
      undefined,
    );
  });

  it('ignora una cotización de otra vela o sin cambios', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    const [series] = chart.live('Candlestick');

    expect(controller.applyQuote(quoteAt(46, 105))).toBe(false); // ya es de la vela siguiente
    expect(controller.applyQuote(quoteAt(39, 105))).toBe(false); // anterior a la última vela
    expect(controller.applyQuote(quoteAt(41, 100.8))).toBe(false); // mismo precio
    expect(series?.update).not.toHaveBeenCalled();
  });

  it('sin velas no hace nada', () => {
    const { controller } = create();
    expect(controller.applyQuote(quoteAt(41, 100))).toBe(false);
  });
});

describe('applyCandles (cada 60 s)', () => {
  it('añade con update la vela nueva que abre el siguiente bucket', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    const [series] = chart.live('Candlestick');
    const next = makeCandle(at(45), {
      open: 100.8,
      high: 101.2,
      low: 100.7,
      close: 101,
      volume: 300,
    });

    controller.applyCandles([CANDLES[1]!, CANDLES[2]!, next]);

    expect(series?.update).toHaveBeenCalledTimes(1);
    expect(series?.update).toHaveBeenCalledWith(
      { time: local(45), open: 100.8, high: 101.2, low: 100.7, close: 101 },
      undefined,
    );
    expect(series?.data).toHaveLength(4);
    expect(chart.live('Histogram')[0]?.data).toHaveLength(4);
    expect(lastSnapshot().count).toBe(4);
  });

  it('corrige la última vela con los datos del servidor', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    const [series] = chart.live('Candlestick');
    const corrected = { ...CANDLES[2]!, close: 100.9, high: 101.3 };

    controller.applyCandles([corrected]);

    expect(series?.data).toHaveLength(3);
    expect(series?.data[2]).toMatchObject({ close: 100.9, high: 101.3 });
  });

  it('corrige una vela anterior con historicalUpdate', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    const [series] = chart.live('Candlestick');

    controller.applyCandles([{ ...CANDLES[1]!, close: 100.9 }]);

    expect(series?.update).toHaveBeenCalledWith(expect.objectContaining({ close: 100.9 }), true);
    expect(series?.data[1]).toMatchObject({ close: 100.9 });
  });

  it('con velas idénticas no envía nada al gráfico', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    const [series] = chart.live('Candlestick');

    controller.applyCandles(structuredClone(CANDLES.slice(-2)));

    expect(series?.update).not.toHaveBeenCalled();
  });

  it('con Heikin-Ashi corrige también las velas HA posteriores a la cambiada', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    controller.setChartType('heikin-ashi');
    const [series] = chart.live('Candlestick');
    const corrected = { ...CANDLES[1]!, close: 102.5, high: 103 };

    controller.applyCandles([corrected]);

    const expected = heikinAshi([CANDLES[0]!, corrected, CANDLES[2]!]);
    expect(series?.data.map((row) => row.close)).toEqual(expected.map((candle) => candle.close));
  });

  it('no rompe el orden en la hora repetida del cambio de horario', () => {
    const controller = new ChartController(document.createElement('div'), {
      onSnapshot: () => {},
      timeZone: 'America/New_York',
    });
    const chart = lastChart();
    // 1 de nov de 2026: a las 06:00 UTC Nueva York retrasa el reloj (02:00 EDT -> 01:00 EST).
    const before = makeCandle(utc(2026, 11, 1, 5, 30)); // 01:30 EDT
    const repeated = makeCandle(utc(2026, 11, 1, 6, 0)); // 01:00 EST: hora de pared ya usada
    const after = makeCandle(utc(2026, 11, 1, 7, 0)); // 02:00 EST

    controller.setData([before], '30m');
    expect(() => {
      controller.applyCandles([repeated]);
      controller.applyCandles([after]);
    }).not.toThrow();

    expect(chart.live('Candlestick')[0]?.data.map((row) => row.time)).toEqual([
      utc(2026, 11, 1, 1, 30),
      utc(2026, 11, 1, 2, 0),
    ]);
  });
});

describe('leyenda', () => {
  it('por defecto muestra la última vela, con el cambio contra el cierre anterior', () => {
    const { controller } = create();
    controller.setData(CANDLES, '5m');

    const { legend } = lastSnapshot();
    expect(legend).toMatchObject({
      time: at(40),
      open: 100.5,
      high: 101,
      low: 99.5,
      close: 100.8,
      volume: 1500,
    });
    expect(legend?.change).toBeCloseTo(0.3, 10);
    expect(legend?.changePercent).toBeCloseTo((0.3 / 100.5) * 100, 8);
  });

  it('al mover el cursor muestra la vela de debajo, con su hora real (sin desplazar)', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');

    chart.moveCrosshair(local(35));

    expect(lastSnapshot().legend).toMatchObject({ time: at(35), close: 100.5, volume: 2000 });
  });

  it('al salir del gráfico (o ir a un punto sin vela) vuelve a la última', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');

    chart.moveCrosshair(local(35));
    chart.moveCrosshair(null);
    expect(lastSnapshot().legend?.time).toBe(at(40));

    chart.moveCrosshair(local(35));
    chart.moveCrosshair(local(1)); // sin vela en esa hora
    expect(lastSnapshot().legend?.time).toBe(at(40));
  });

  it('con Heikin-Ashi muestra los precios reales, no los de la vela HA', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    controller.setChartType('heikin-ashi');

    chart.moveCrosshair(local(35));

    expect(lastSnapshot().legend).toMatchObject({ open: 101, close: 100.5 });
  });

  it('no emite si el cursor sigue sobre la misma vela', () => {
    const { controller, chart } = create();
    controller.setData(CANDLES, '5m');
    chart.moveCrosshair(local(35));
    const count = snapshots.length;

    chart.moveCrosshair(local(35));

    expect(snapshots).toHaveLength(count);
  });
});
