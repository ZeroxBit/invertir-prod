// @vitest-environment jsdom
import type { Candle } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartController, type ChartSnapshot, type CompareEntry } from './chart-controller';
import { FALLBACK_THEME, SERIES_PALETTE_DARK, SERIES_PALETTE_LIGHT } from './lib/colors';
import { defaultParams } from './lib/indicators/definitions';
import type { IndicatorKind } from './lib/indicators/types';
import { makeCandle, syntheticCandles, utc } from './lib/test-helpers';
import { lastChart, resetCharts, type FakeChart, type FakeSeries } from './lightweight-charts-mock';

vi.mock('lightweight-charts', async () => (await import('./lightweight-charts-mock')).mock);

const DAY = 86_400;
const START = utc(2026, 1, 5);
const MAIN: Candle[] = syntheticCandles(120, START, DAY, 7);
const MSFT: Candle[] = syntheticCandles(120, START, DAY, 21);
const pct = (close: number, base: number) => (close / base - 1) * 100;

let snapshots: ChartSnapshot[];
const lastSnapshot = () => snapshots[snapshots.length - 1] as ChartSnapshot;

function create() {
  const controller = new ChartController(document.createElement('div'), {
    onSnapshot: (snapshot) => snapshots.push(snapshot),
    timeZone: 'America/Mexico_City',
  });
  controller.setTheme(FALLBACK_THEME);
  controller.setChartType('line');
  return { controller, chart: lastChart() };
}

const entry = (
  symbol: string,
  candles: readonly Candle[] | null,
  slot = 0,
  visibleStart = 0,
): CompareEntry => ({ symbol, slot, candles, visibleStart });

/** Las series de línea del panel del precio: la principal y luego las comparadas. */
const priceLines = (chart: FakeChart): FakeSeries[] =>
  chart.live('Line').filter((series) => series.paneIndex === 0);
const values = (series: FakeSeries | undefined) =>
  series?.data.map((row) => row.value ?? null) ?? [];

beforeEach(() => {
  resetCharts();
  snapshots = [];
});

describe('modo comparación: normalización a %', () => {
  it('la principal pasa a % desde el cierre de su primera vela visible (base 0 %)', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');
    expect(values(priceLines(chart)[0])[5]).toBeCloseTo(MAIN[5]!.close, 10);

    controller.setComparison([entry('MSFT', MSFT)]);

    const [main] = priceLines(chart);
    const base = MAIN[0]!.close;
    expect(values(main)[0]).toBe(0);
    expect(values(main)[7]).toBeCloseTo(pct(MAIN[7]!.close, base), 10);
  });

  it('el comparado usa sus propias velas y su propia base', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');

    controller.setComparison([entry('MSFT', MSFT)]);

    const compared = priceLines(chart)[1];
    expect(values(compared)[0]).toBe(0);
    expect(values(compared)[30]).toBeCloseTo(pct(MSFT[30]!.close, MSFT[0]!.close), 10);
    expect(compared?.data.map((row) => row.time)).toEqual(MSFT.map((candle) => candle.time));
  });

  it('la base es la primera vela VISIBLE: las de calentamiento quedan con % relativo a ella', () => {
    const { controller, chart } = create();
    controller.setComparison([entry('MSFT', MSFT, 0, 40)]);
    controller.setData(MAIN, '1d', 40);

    const [main, compared] = priceLines(chart);
    expect(values(main)[40]).toBe(0);
    expect(values(main)[10]).toBeCloseTo(pct(MAIN[10]!.close, MAIN[40]!.close), 10);
    expect(values(compared)[40]).toBe(0);
    expect(values(compared)[0]).toBeCloseTo(pct(MSFT[0]!.close, MSFT[40]!.close), 10);
  });

  it('hasta tres comparados, cada uno con su color de la paleta', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');

    controller.setComparison([
      entry('MSFT', MSFT, 0),
      entry('SPY', syntheticCandles(120, START, DAY, 5), 1),
      entry('QQQ', syntheticCandles(120, START, DAY, 9), 2),
    ]);

    expect(priceLines(chart)).toHaveLength(4);
    expect(
      priceLines(chart)
        .slice(1)
        .map((series) => series.options.color),
    ).toEqual(SERIES_PALETTE_LIGHT.slice(0, 3));
    expect(lastSnapshot().compareColors).toEqual({
      MSFT: SERIES_PALETTE_LIGHT[0],
      SPY: SERIES_PALETTE_LIGHT[1],
      QQQ: SERIES_PALETTE_LIGHT[2],
    });
  });

  it('series con horarios distintos (EUR/USD 24 h frente a una sesión): cada una en sus instantes', () => {
    const { controller, chart } = create();
    const session = syntheticCandles(60, utc(2026, 12, 1, 14, 30), 300, 7); // 14:30Z a 19:25Z
    const forex = syntheticCandles(200, utc(2026, 12, 1, 6, 0), 300, 3); // 06:00Z a 22:35Z
    controller.setData(session, '5m');

    controller.setComparison([entry('EUR/USD', forex)]);

    const [main, compared] = priceLines(chart);
    expect(main?.data).toHaveLength(60);
    expect(compared?.data).toHaveLength(200);
    // Mismas horas locales (UTC-6): la principal empieza a las 8:30 y la divisa a las 0:00.
    expect(main?.data[0]?.time).toBe(utc(2026, 12, 1, 8, 30));
    expect(compared?.data[0]?.time).toBe(utc(2026, 12, 1, 0, 0));
  });

  it('un comparado sin velas (cargando, sin intradía, sin datos) cuenta para el modo pero no se dibuja', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');

    controller.setComparison([entry('CSPX.L', null)]);

    expect(priceLines(chart)).toHaveLength(1);
    expect(values(priceLines(chart)[0])[0]).toBe(0); // la principal ya está en %
    expect(lastSnapshot().compareValues).toEqual({});
  });

  it('una base inválida (cierre 0) deja huecos en el comparado, no ceros ni infinitos', () => {
    const { controller, chart } = create();
    const zero = MSFT.map((candle, i) => (i === 0 ? { ...candle, close: 0 } : candle));
    controller.setData(MAIN, '1d');

    controller.setComparison([entry('MSFT', zero)]);

    expect(values(priceLines(chart)[1]).every((value) => value === null)).toBe(true);
  });
});

describe('eje en % y línea base', () => {
  it('el eje se escribe como porcentaje con signo y vuelve a ser un precio al salir', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');
    controller.setInstrument({ symbol: 'AAPL', type: 'stock' });
    const format = () =>
      priceLines(chart)[0]?.options.priceFormat as { formatter: (value: number) => string };
    expect(format().formatter(12.345)).toBe('12.35');

    controller.setComparison([entry('MSFT', MSFT)]);
    expect(format().formatter(12.345)).toBe('+12.35%');
    expect(format().formatter(-3)).toBe('-3.00%');
    expect(format().formatter(0)).toBe('0.00%');

    controller.setComparison([]);
    expect(format().formatter(12.345)).toBe('12.35');
  });

  it('dibuja una línea base en 0 % solo mientras se compara', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');
    const main = () => priceLines(chart)[0];
    expect(main()?.priceLines).toEqual([]);

    controller.setComparison([entry('MSFT', MSFT)]);
    expect(main()?.priceLines.map((line) => line.price)).toEqual([0]);

    controller.setComparison([entry('MSFT', MSFT), entry('SPY', MAIN, 1)]);
    expect(main()?.priceLines).toHaveLength(1); // no se duplica

    controller.setComparison([]);
    expect(main()?.priceLines).toEqual([]);
  });

  it('al salir, la serie principal vuelve a los precios y no quedan series comparadas', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');
    controller.setComparison([entry('MSFT', MSFT)]);

    controller.setComparison([]);

    expect(priceLines(chart)).toHaveLength(1);
    expect(values(priceLines(chart)[0])[5]).toBeCloseTo(MAIN[5]!.close, 10);
    expect(lastSnapshot().mainPercent).toBeNull();
  });

  it('cambiar el tipo de gráfico en modo comparación mantiene la línea base en la serie nueva', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');
    controller.setComparison([entry('MSFT', MSFT)]);

    controller.setChartType('area');

    expect(chart.live('Area')[0]?.priceLines.map((line) => line.price)).toEqual([0]);
  });
});

describe('indicadores al comparar', () => {
  const add = (controller: ChartController, ...kinds: IndicatorKind[]) =>
    controller.setIndicators(
      kinds.map((kind, slot) => ({
        id: `${kind}-1`,
        kind,
        params: { ...defaultParams(kind) },
        slot,
      })),
    );

  it('los superpuestos al precio se ocultan, los de panel siguen sobre el principal, y todo vuelve al salir', () => {
    const { controller, chart } = create();
    add(controller, 'sma', 'rsi');
    controller.setData(MAIN, '1d');
    // Principal (línea) + SMA en el panel del precio; RSI en el suyo.
    expect(priceLines(chart)).toHaveLength(2);
    const rsiBefore = values(chart.live('Line').find((s) => s.paneIndex > 1));

    controller.setComparison([entry('MSFT', MSFT)]);

    expect(priceLines(chart)).toHaveLength(2); // principal + MSFT: la SMA ya no está
    expect(lastSnapshot().indicatorValues['sma-1']).toEqual([]);
    const rsiDuring = chart.live('Line').find((s) => s.paneIndex > 1);
    expect(values(rsiDuring)).toEqual(rsiBefore); // el RSI sigue con los precios reales
    expect(lastSnapshot().indicatorValues['rsi-1']?.[0]?.value).not.toBeNull();

    controller.setComparison([]);

    expect(priceLines(chart)).toHaveLength(2); // principal + SMA otra vez
    expect(lastSnapshot().indicatorValues['sma-1']?.[0]?.value).not.toBeNull();
  });
});

describe('en vivo', () => {
  const last = MAIN[MAIN.length - 1] as Candle;
  const quoteAt = (price: number, candle: Candle = last) => ({
    price,
    updatedAt: new Date((candle.time + 3600) * 1000).toISOString(),
  });

  it('una cotización de la principal actualiza su último punto en %', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');
    controller.setComparison([entry('MSFT', MSFT)]);
    const main = priceLines(chart)[0];
    main?.update.mockClear();

    expect(controller.applyQuote(quoteAt(500))).toBe(true);

    expect(main?.update.mock.calls[0]?.[0]).toEqual({
      time: last.time,
      value: pct(500, MAIN[0]!.close),
    });
  });

  it('una cotización del comparado se funde con su última vela y actualiza su serie', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');
    controller.setComparison([entry('MSFT', MSFT)]);
    const compared = priceLines(chart)[1];
    compared?.update.mockClear();
    const lastMsft = MSFT[MSFT.length - 1] as Candle;

    expect(controller.applyCompareQuote('MSFT', quoteAt(999, lastMsft))).toBe(true);

    expect(compared?.update).toHaveBeenCalledTimes(1);
    expect(compared?.update.mock.calls[0]?.[0]).toEqual({
      time: lastMsft.time,
      value: pct(999, MSFT[0]!.close),
    });
    expect(lastSnapshot().compareValues.MSFT).toBeCloseTo(pct(999, MSFT[0]!.close), 10);
    expect(compared?.data).toHaveLength(MSFT.length);
  });

  it('ignora una cotización de un símbolo que no se compara o de otra vela', () => {
    const { controller } = create();
    controller.setData(MAIN, '1d');
    controller.setComparison([entry('MSFT', MSFT)]);

    expect(controller.applyCompareQuote('SPY', quoteAt(1))).toBe(false);
    expect(
      controller.applyCompareQuote('MSFT', {
        price: 1,
        updatedAt: new Date(START * 1000).toISOString(),
      }),
    ).toBe(false);
  });
});

describe('leyenda: % bajo el cursor', () => {
  it('por defecto, el % de la última vela de cada serie', () => {
    const { controller } = create();
    controller.setData(MAIN, '1d');
    controller.setComparison([entry('MSFT', MSFT)]);

    expect(lastSnapshot().mainPercent).toBeCloseTo(pct(MAIN[119]!.close, MAIN[0]!.close), 10);
    expect(lastSnapshot().compareValues.MSFT).toBeCloseTo(
      pct(MSFT[119]!.close, MSFT[0]!.close),
      10,
    );
  });

  it('con el cursor, el de la vela de debajo (en cada serie, la última igual o anterior al instante)', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');
    controller.setComparison([entry('MSFT', MSFT)]);

    chart.moveCrosshair(MAIN[30]!.time);

    expect(lastSnapshot().mainPercent).toBeCloseTo(pct(MAIN[30]!.close, MAIN[0]!.close), 10);
    expect(lastSnapshot().compareValues.MSFT).toBeCloseTo(pct(MSFT[30]!.close, MSFT[0]!.close), 10);
  });

  it('con horarios distintos, el cursor entre dos velas del comparado da la anterior', () => {
    const { controller, chart } = create();
    const session = syntheticCandles(10, utc(2026, 12, 1, 14, 30), 300, 7);
    const sparse = [0, 1, 2].map((i) =>
      makeCandle(utc(2026, 12, 1, 14, 30) + i * 900, { close: 100 + i * 10 }),
    ); // cada 15 min
    controller.setData(session, '5m');
    controller.setComparison([entry('BTC/USD', sparse)]);
    const local = (minutes: number) => utc(2026, 12, 1, 8, 30) + minutes * 60;

    chart.moveCrosshair(local(0));
    expect(lastSnapshot().compareValues['BTC/USD']).toBe(0);
    chart.moveCrosshair(local(20)); // entre las velas de +15 y +30
    expect(lastSnapshot().compareValues['BTC/USD']).toBeCloseTo(10, 10);
    chart.moveCrosshair(local(30));
    expect(lastSnapshot().compareValues['BTC/USD']).toBeCloseTo(20, 10);
  });

  it('al salir de la comparación no hay porcentajes', () => {
    const { controller } = create();
    controller.setData(MAIN, '1d');
    controller.setComparison([entry('MSFT', MSFT)]);
    controller.setComparison([]);

    expect(lastSnapshot().compareValues).toEqual({});
  });
});

describe('encuadre', () => {
  it('con comparación y calentamiento se encuadra por instantes, no por posiciones de la unión', () => {
    const { controller, chart } = create();
    controller.setComparison([entry('MSFT', MSFT, 0, 40)]);

    controller.setData(MAIN, '1d', 40);

    expect(chart.visibleRange).toEqual({ from: MAIN[40]!.time, to: MAIN[119]!.time });
    expect(chart.visibleLogicalRange).toBeNull();
  });

  it('keepView conserva el rango visible si los datos nuevos lo contienen', () => {
    const { controller, chart } = create();
    controller.setData(MAIN.slice(40), '1d', 0);
    chart.visibleRange = { from: MAIN[60]!.time, to: MAIN[100]!.time };
    chart.fitContent.mockClear();

    // Se vuelve a pedir lo mismo con más velas por la izquierda (calentamiento).
    controller.setData(MAIN, '1d', 40, true);

    expect(chart.visibleRange).toEqual({ from: MAIN[60]!.time, to: MAIN[100]!.time });
    expect(chart.visibleLogicalRange).toBeNull();
    expect(chart.fitContent).not.toHaveBeenCalled();
  });

  it('keepView no conserva un rango que los datos nuevos no contienen: encuadra como siempre', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d', 0);
    chart.visibleRange = { from: MAIN[0]!.time, to: MAIN[119]!.time };

    controller.setData(MAIN.slice(50), '1d', 0, true);

    expect(chart.visibleRange).toEqual({ from: MAIN[0]!.time, to: MAIN[119]!.time }); // sin tocar
    expect(chart.fitContent).toHaveBeenCalledTimes(2);
  });

  it('sin keepView (cambio de rango o de intervalo) siempre encuadra lo nuevo', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d', 0);
    chart.visibleRange = { from: MAIN[60]!.time, to: MAIN[100]!.time };

    controller.setData(MAIN, '1d', 0);

    expect(chart.fitContent).toHaveBeenCalledTimes(2);
    expect(chart.visibleRange).toEqual({ from: MAIN[60]!.time, to: MAIN[100]!.time }); // no lo pisó
  });
});

describe('tema', () => {
  it('un cambio de tema recolorea los comparados', () => {
    const { controller, chart } = create();
    controller.setData(MAIN, '1d');
    controller.setComparison([entry('MSFT', MSFT, 1)]);

    controller.setTheme({ ...FALLBACK_THEME, dark: true, palette: SERIES_PALETTE_DARK });

    expect(priceLines(chart).at(-1)?.options.color).toBe(SERIES_PALETTE_DARK[1]);
    expect(lastSnapshot().compareColors.MSFT).toBe(SERIES_PALETTE_DARK[1]);
  });
});
