import {
  isIntraday,
  type Candle,
  type InstrumentType,
  type Quote,
  type Timeframe,
} from '@invertir/shared';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  type DeepPartial,
  type ChartOptions,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { formatNumber, formatVolume, priceDecimals } from '@/lib/format';
import { formatCrosshairTime, formatTickMark } from './lib/axis-format';
import { withAlpha, type ChartTheme, FALLBACK_THEME } from './lib/colors';
import { heikinAshi, heikinAshiNext } from './lib/heikin-ashi';
import { legendAt, type LegendData } from './lib/legend';
import { mergeCandles, mergeQuote } from './lib/merge';
import type { ChartType } from './lib/options';
import { browserTimeZone, chartTime, placeCandles, type PlacedCandle } from './lib/time-zone';
import { hasVolume } from './lib/volume';

/** Lo que el gráfico le cuenta a la interfaz: la leyenda y los datos para el resumen accesible. */
export interface ChartSnapshot {
  /** Vela bajo el cursor o, sin cursor, la última. */
  legend: LegendData | null;
  first: Candle | null;
  last: Candle | null;
  count: number;
  /** Si se dibuja el panel de volumen (no lo hay con todo el volumen en 0). */
  hasVolume: boolean;
}

export interface ChartControllerOptions {
  /** Se llama cada vez que cambian los datos o la vela bajo el cursor. */
  onSnapshot: (snapshot: ChartSnapshot) => void;
  /** Zona horaria para las velas intradía (por defecto, la del navegador). */
  timeZone?: string;
}

/** Vela a dibujar: su `time` en el eje (ya desplazado en intradía) y sus valores. */
interface Row {
  time: number;
  candle: Candle;
}

/** La serie principal; oculta las diferencias entre velas, barras, línea y área. */
interface MainSeries {
  api: ISeriesApi<SeriesType>;
  setData(rows: Row[]): void;
  update(row: Row, historical: boolean): void;
  applyTheme(theme: ChartTheme): void;
  applyDecimals(decimals: number): void;
}

const VOLUME_PANE = 1;
/** Peso del panel de precio frente al de volumen. */
const PRICE_PANE_STRETCH = 4;
const VOLUME_ALPHA = 0.5;

const utc = (time: number) => time as UTCTimestamp;

function priceFormat(decimals: number) {
  return {
    type: 'custom' as const,
    formatter: (price: number) => formatNumber(price, { decimals }),
    minMove: 10 ** -decimals,
  };
}

function candlestickOptions(theme: ChartTheme) {
  return {
    upColor: theme.up,
    downColor: theme.down,
    borderUpColor: theme.up,
    borderDownColor: theme.down,
    wickUpColor: theme.up,
    wickDownColor: theme.down,
  };
}

function createMainSeries(chart: IChartApi, type: ChartType, theme: ChartTheme): MainSeries {
  const toOhlc = ({ time, candle }: Row) => ({
    time: utc(time),
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
  });
  const toValue = ({ time, candle }: Row) => ({ time: utc(time), value: candle.close });

  if (type === 'bars') {
    const series = chart.addSeries(BarSeries, { upColor: theme.up, downColor: theme.down });
    return {
      api: series,
      setData: (rows) => series.setData(rows.map(toOhlc)),
      update: (row, historical) => series.update(toOhlc(row), historical || undefined),
      applyTheme: (t) => series.applyOptions({ upColor: t.up, downColor: t.down }),
      applyDecimals: (decimals) => series.applyOptions({ priceFormat: priceFormat(decimals) }),
    };
  }

  if (type === 'line') {
    const series = chart.addSeries(LineSeries, { color: theme.accent, lineWidth: 2 });
    return {
      api: series,
      setData: (rows) => series.setData(rows.map(toValue)),
      update: (row, historical) => series.update(toValue(row), historical || undefined),
      applyTheme: (t) => series.applyOptions({ color: t.accent }),
      applyDecimals: (decimals) => series.applyOptions({ priceFormat: priceFormat(decimals) }),
    };
  }

  if (type === 'area') {
    const areaOptions = (t: ChartTheme) => ({
      lineColor: t.accent,
      topColor: withAlpha(t.accent, 0.3),
      bottomColor: withAlpha(t.accent, 0.02),
    });
    const series = chart.addSeries(AreaSeries, { ...areaOptions(theme), lineWidth: 2 });
    return {
      api: series,
      setData: (rows) => series.setData(rows.map(toValue)),
      update: (row, historical) => series.update(toValue(row), historical || undefined),
      applyTheme: (t) => series.applyOptions(areaOptions(t)),
      applyDecimals: (decimals) => series.applyOptions({ priceFormat: priceFormat(decimals) }),
    };
  }

  // Velas y Heikin-Ashi: la misma serie; cambian los datos que recibe.
  const series = chart.addSeries(CandlestickSeries, candlestickOptions(theme));
  return {
    api: series,
    setData: (rows) => series.setData(rows.map(toOhlc)),
    update: (row, historical) => series.update(toOhlc(row), historical || undefined),
    applyTheme: (t) => series.applyOptions(candlestickOptions(t)),
    applyDecimals: (decimals) => series.applyOptions({ priceFormat: priceFormat(decimals) }),
  };
}

/** Opciones del gráfico que dependen del tema (colores y tipografía). */
function themedOptions(theme: ChartTheme): DeepPartial<ChartOptions> {
  const grid = { color: withAlpha(theme.grid, 0.55) };
  const crosshairLine = { color: theme.crosshair, labelBackgroundColor: theme.crosshair };
  return {
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: theme.text,
      fontFamily: theme.fontFamily,
      fontSize: 12,
      attributionLogo: true,
      panes: { separatorColor: theme.border, separatorHoverColor: withAlpha(theme.text, 0.25) },
    },
    grid: { vertLines: grid, horzLines: grid },
    crosshair: { mode: CrosshairMode.Normal, vertLine: crosshairLine, horzLine: crosshairLine },
    rightPriceScale: { borderColor: theme.border },
    timeScale: { borderColor: theme.border },
  };
}

/**
 * Envuelve un gráfico de Lightweight Charts: crea las series, aplica el tema, coloca las velas en
 * el eje (con el desplazamiento de zona horaria) y recibe las actualizaciones en vivo. React solo
 * le da órdenes (`setData`, `applyQuote`…) y recibe un {@link ChartSnapshot} con lo que la
 * interfaz necesita (la leyenda, el resumen accesible).
 *
 * Es dueño de la lista de velas reales (en UTC); lo que se dibuja se deriva de ella: en
 * Heikin-Ashi, las velas HA; en línea y área, los cierres.
 */
export class ChartController {
  private readonly chart: IChartApi;
  private readonly timeZone: string | undefined;
  private readonly onSnapshot: (snapshot: ChartSnapshot) => void;
  private main: MainSeries | null = null;
  private volume: ISeriesApi<'Histogram'> | null = null;
  private chartType: ChartType = 'candles';
  private theme: ChartTheme = FALLBACK_THEME;
  private instrument: { symbol?: string; type?: InstrumentType } = {};
  private interval: Timeframe = '1d';
  private raw: Candle[] = [];
  private ha: Candle[] = [];
  private placed: PlacedCandle[] = [];
  private indexByTime = new Map<number, number>();
  private hoverIndex: number | null = null;
  private disposed = false;

  private readonly onCrosshairMove = (param: MouseEventParams<Time>): void => {
    const index =
      param.point && typeof param.time === 'number'
        ? (this.indexByTime.get(param.time) ?? null)
        : null;
    if (index === this.hoverIndex) return;
    this.hoverIndex = index;
    this.emit();
  };

  constructor(container: HTMLElement, options: ChartControllerOptions) {
    this.onSnapshot = options.onSnapshot;
    this.timeZone = options.timeZone ?? browserTimeZone();
    this.chart = createChart(container, {
      autoSize: true,
      ...themedOptions(this.theme),
      localization: {
        locale: 'es-MX',
        timeFormatter: (time: Time) => formatCrosshairTime(time, this.interval),
      },
      timeScale: {
        borderColor: this.theme.border,
        timeVisible: false,
        secondsVisible: false,
        rightOffset: 4,
        minBarSpacing: 2,
        tickMarkFormatter: (time: Time, type: number) => formatTickMark(time, type),
      },
      // Con el dedo, un deslizamiento vertical sobre el gráfico debe mover la página.
      handleScroll: { vertTouchDrag: false },
    });
    this.chart.subscribeCrosshairMove(this.onCrosshairMove);
    this.main = createMainSeries(this.chart, this.chartType, this.theme);
  }

  /** Símbolo y tipo del instrumento: dan los decimales del eje de precios. */
  setInstrument(instrument: { symbol?: string; type?: InstrumentType }): void {
    this.instrument = instrument;
    this.applyDecimals();
  }

  /** Aplica los colores del tema (se llama al cambiar entre claro y oscuro). */
  setTheme(theme: ChartTheme): void {
    if (this.disposed) return;
    this.theme = theme;
    this.chart.applyOptions(themedOptions(theme));
    this.main?.applyTheme(theme);
    this.volume?.setData(this.placed.map((placed) => this.volumePoint(placed)));
  }

  /** Cambia el tipo de gráfico conservando los datos y la posición del eje de tiempo. */
  setChartType(type: ChartType): void {
    if (this.disposed || type === this.chartType) return;
    this.chartType = type;
    // La serie nueva se crea ANTES de quitar la vieja: el panel de precio nunca queda vacío (un
    // panel vacío se elimina y el de volumen pasaría a ser el primero).
    const previous = this.main;
    this.main = createMainSeries(this.chart, type, this.theme);
    if (previous) this.chart.removeSeries(previous.api);
    this.renderAll(false);
  }

  /** Sustituye todas las velas (carga inicial o cambio de intervalo o rango) y las encuadra. */
  setData(candles: readonly Candle[], interval: Timeframe): void {
    if (this.disposed) return;
    this.raw = [...candles];
    this.interval = interval;
    this.renderAll(true);
  }

  /**
   * Aplica velas recientes (la petición periódica) con `update`: las existentes se corrigen y las
   * nuevas se añaden. En Heikin-Ashi también se recalculan las velas que siguen a la primera
   * cambiada, porque cada una depende de la anterior.
   */
  applyCandles(incoming: readonly Candle[]): void {
    if (this.disposed || !this.main) return;
    const { candles, changed } = mergeCandles(this.raw, incoming);
    const firstChanged = changed[0];
    if (!firstChanged) return;

    this.raw = candles;
    const start = candles.findIndex((candle) => candle.time === firstChanged.time);
    if (this.chartType === 'heikin-ashi') this.recomputeHeikinAshiFrom(start);

    const indices =
      this.chartType === 'heikin-ashi'
        ? Array.from({ length: candles.length - start }, (_, offset) => start + offset)
        : changed.map((candle) => candles.findIndex((item) => item.time === candle.time));
    for (const index of indices) this.pushCandle(index);
    this.emit();
  }

  /**
   * Funde una cotización en vivo con la última vela (cierre, y máximo y mínimo si los supera) y la
   * actualiza en el gráfico. Devuelve `false` si no hizo nada (ver `mergeQuote`).
   */
  applyQuote(quote: Pick<Quote, 'price' | 'updatedAt'>): boolean {
    if (this.disposed || !this.main) return false;
    const index = this.raw.length - 1;
    const last = this.raw[index];
    if (!last) return false;
    const merged = mergeQuote(last, quote, this.interval);
    if (!merged) return false;

    this.raw[index] = merged;
    if (this.chartType === 'heikin-ashi') this.recomputeHeikinAshiFrom(index);
    this.pushCandle(index);
    this.emit();
    return true;
  }

  /** Quita el gráfico y todos sus elementos del DOM. No se puede usar después. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.chart.unsubscribeCrosshairMove(this.onCrosshairMove);
    this.chart.remove();
    this.main = null;
    this.volume = null;
  }

  private displayCandle(index: number): Candle {
    return (this.chartType === 'heikin-ashi' ? this.ha[index] : this.raw[index]) as Candle;
  }

  private recomputeHeikinAshiFrom(start: number): void {
    for (let index = start; index < this.raw.length; index += 1) {
      this.ha[index] = heikinAshiNext(this.ha[index - 1], this.raw[index] as Candle);
    }
    this.ha.length = this.raw.length;
  }

  private volumePoint({ time, index }: PlacedCandle) {
    const candle = this.displayCandle(index);
    const color = candle.close >= candle.open ? this.theme.up : this.theme.down;
    return { time: utc(time), value: candle.volume, color: withAlpha(color, VOLUME_ALPHA) };
  }

  /** Redibuja todo desde la lista de velas reales. */
  private renderAll(fit: boolean): void {
    const main = this.main;
    if (!main) return;
    if (this.chartType === 'heikin-ashi') this.ha = heikinAshi(this.raw);

    this.placed = placeCandles(this.raw, this.interval, this.timeZone);
    this.indexByTime = new Map(this.placed.map(({ time, index }) => [time, index]));
    this.hoverIndex = null;

    this.chart.timeScale().applyOptions({ timeVisible: isIntraday(this.interval) });
    this.syncVolume();
    this.applyDecimals();
    main.setData(
      this.placed.map(({ time, index }) => ({ time, candle: this.displayCandle(index) })),
    );
    this.volume?.setData(this.placed.map((placed) => this.volumePoint(placed)));
    if (fit) this.chart.timeScale().fitContent();
    this.emit();
  }

  /** Crea o quita el panel de volumen según haya volumen que mostrar. */
  private syncVolume(): void {
    const wanted = hasVolume(this.raw);
    if (wanted && !this.volume) {
      this.volume = this.chart.addSeries(
        HistogramSeries,
        {
          priceFormat: { type: 'custom', formatter: formatVolume, minMove: 1 },
          lastValueVisible: false,
          priceLineVisible: false,
        },
        VOLUME_PANE,
      );
      const panes = this.chart.panes();
      panes[0]?.setStretchFactor(PRICE_PANE_STRETCH);
      panes[VOLUME_PANE]?.setStretchFactor(1);
    } else if (!wanted && this.volume) {
      this.chart.removeSeries(this.volume);
      this.volume = null;
    }
  }

  private applyDecimals(): void {
    const close = this.raw[this.raw.length - 1]?.close;
    if (close === undefined) return;
    this.main?.applyDecimals(priceDecimals(close, this.instrument));
  }

  /** Envía una vela al gráfico con `update` (la última se corrige; una posterior se añade). */
  private pushCandle(index: number): void {
    const main = this.main;
    const candle = this.raw[index];
    if (!main || !candle) return;

    const time = chartTime(candle.time, this.interval, this.timeZone);
    const last = this.placed[this.placed.length - 1];
    let historical = false;
    if (last && time < last.time) {
      // Una vela intermedia solo se puede corregir si existe; no se inserta una nueva.
      if (!this.indexByTime.has(time)) return;
      historical = true;
    } else if (last && time === last.time) {
      // Misma hora de pared que otra vela (la hora repetida del cambio de horario): se omite.
      if (last.index !== index) return;
    } else {
      this.placed.push({ time, index });
      this.indexByTime.set(time, index);
    }

    main.update({ time, candle: this.displayCandle(index) }, historical);
    this.volume?.update(this.volumePoint({ time, index }), historical || undefined);
  }

  private emit(): void {
    const last = this.raw[this.raw.length - 1] ?? null;
    const index = this.hoverIndex ?? this.raw.length - 1;
    this.onSnapshot({
      legend: legendAt(this.raw, index),
      first: this.raw[0] ?? null,
      last,
      count: this.raw.length,
      hasVolume: this.volume !== null,
    });
  }
}
