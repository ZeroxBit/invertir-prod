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
  LineStyle,
  createChart,
  type DeepPartial,
  type ChartOptions,
  type IChartApi,
  type IPriceLine,
  type LineData,
  type WhitespaceData,
  type ISeriesApi,
  type MouseEventParams,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { priceDecimals } from '@/lib/format';
import { formatCrosshairTime, formatTickMark } from './lib/axis-format';
import { withAlpha, seriesColor, type ChartTheme, FALLBACK_THEME } from './lib/colors';
import { baseClose, percentAt, percentFromBase } from './lib/compare';
import { heikinAshi, heikinAshiNext } from './lib/heikin-ashi';
import { IndicatorLayer, type IndicatorReadout, type LayerContext } from './indicator-layer';
import type { IndicatorInstance } from './lib/indicators/types';
import { legendAt, type LegendData } from './lib/legend';
import { mergeCandles, mergeQuote } from './lib/merge';
import type { ChartType } from './lib/options';
import { customPriceFormat, PERCENT_PRICE_FORMAT, VOLUME_PRICE_FORMAT } from './lib/price-format';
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
  /** Valor de cada línea de cada indicador activo en la vela de la leyenda (por `id`). */
  indicatorValues: Record<string, IndicatorReadout[]>;
  /** Color principal de cada indicador activo (por `id`), ya con el tema aplicado. */
  indicatorColors: Record<string, string>;
  /** Modo comparación: % de la serie principal en la vela de la leyenda (si no, `null`). */
  mainPercent: number | null;
  /** % de cada símbolo comparado con velas, en el instante de la leyenda (por símbolo). */
  compareValues: Record<string, number | null>;
  /** Color de cada símbolo comparado con velas (por símbolo). */
  compareColors: Record<string, string>;
}

/**
 * Un símbolo comparado con el principal. `candles` es `null` mientras no han llegado (o si no
 * tiene: sin intradía, sin seguimiento, error): el símbolo cuenta para el modo comparación pero no
 * se dibuja. `visibleStart` es la posición de su primera vela visible (la base del %).
 */
export interface CompareEntry {
  symbol: string;
  /** Posición de la paleta de series. */
  slot: number;
  candles: readonly Candle[] | null;
  visibleStart: number;
}

/** Serie de un símbolo comparado, ya colocada en el eje y normalizada a %. */
interface CompareSeries {
  entry: CompareEntry;
  raw: Candle[];
  placed: PlacedCandle[];
  base: number | null;
  times: number[];
  percents: (number | null)[];
  api: ISeriesApi<'Line'>;
}

/** Cierre de la vela `index`, o `NaN` si no existe. */
const legendCloseOf = (raw: readonly Candle[], index: number): number =>
  raw[index]?.close ?? Number.NaN;

const pointOf = (time: number, value: number | null): LineData | WhitespaceData =>
  value === null ? { time: utc(time) } : { time: utc(time), value };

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
  applyFormat(format: ReturnType<typeof customPriceFormat>): void;
}

const VOLUME_PANE = 1;
/** Peso del panel de precio frente al de volumen (1) y a cada panel de indicador. */
const PRICE_PANE_STRETCH = 4;
const INDICATOR_PANE_STRETCH = 1.15;
/** Huecos a la derecha de la última vela (en velas), el `rightOffset` del eje de tiempo. */
const RIGHT_OFFSET = 4;
const VOLUME_ALPHA = 0.5;

const utc = (time: number) => time as UTCTimestamp;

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
      applyFormat: (format) => series.applyOptions({ priceFormat: format }),
    };
  }

  if (type === 'line') {
    const series = chart.addSeries(LineSeries, { color: theme.accent, lineWidth: 2 });
    return {
      api: series,
      setData: (rows) => series.setData(rows.map(toValue)),
      update: (row, historical) => series.update(toValue(row), historical || undefined),
      applyTheme: (t) => series.applyOptions({ color: t.accent }),
      applyFormat: (format) => series.applyOptions({ priceFormat: format }),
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
      applyFormat: (format) => series.applyOptions({ priceFormat: format }),
    };
  }

  // Velas y Heikin-Ashi: la misma serie; cambian los datos que recibe.
  const series = chart.addSeries(CandlestickSeries, candlestickOptions(theme));
  return {
    api: series,
    setData: (rows) => series.setData(rows.map(toOhlc)),
    update: (row, historical) => series.update(toOhlc(row), historical || undefined),
    applyTheme: (t) => series.applyOptions(candlestickOptions(t)),
    applyFormat: (format) => series.applyOptions({ priceFormat: format }),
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
  private readonly layer: IndicatorLayer;
  /** Hay que volver a crear el volumen y los indicadores (cambió algo que los afecta). */
  private auxDirty = true;
  private chartType: ChartType = 'candles';
  private theme: ChartTheme = FALLBACK_THEME;
  private instrument: { symbol?: string; type?: InstrumentType } = {};
  private interval: Timeframe = '1d';
  private raw: Candle[] = [];
  private ha: Candle[] = [];
  private placed: PlacedCandle[] = [];
  private indexByTime = new Map<number, number>();
  private hoverIndex: number | null = null;
  private hoverTime: number | null = null;
  private compare: readonly CompareEntry[] = [];
  private compareSeries: CompareSeries[] = [];
  private baseline: { series: ISeriesApi<SeriesType>; line: IPriceLine } | null = null;
  /** Posición de la primera vela visible: las anteriores son calentamiento de los indicadores. */
  private visibleStart = 0;
  private disposed = false;

  private readonly onCrosshairMove = (param: MouseEventParams<Time>): void => {
    const time = param.point && typeof param.time === 'number' ? param.time : null;
    const index = time === null ? null : (this.indexByTime.get(time) ?? null);
    if (index === this.hoverIndex && time === this.hoverTime) return;
    this.hoverIndex = index;
    this.hoverTime = time;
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
    this.layer = new IndicatorLayer(this.chart);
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
    // El volumen y los indicadores llevan los colores del tema: se vuelven a crear.
    this.auxDirty = true;
    if (this.raw.length > 0) {
      this.renderAuxiliary();
      this.dropBaseline();
      this.renderCompare();
      this.emit();
    }
  }

  /**
   * Los símbolos comparados con el principal (hasta 3). Con alguno, el modo comparación: todas las
   * series se muestran como % de cambio desde el cierre de su primera vela visible, con la línea
   * base en 0 %, y los indicadores superpuestos al precio se ocultan. Quien llama pone el
   * gráfico en línea y lo devuelve a su tipo al quitar el último.
   */
  setComparison(entries: readonly CompareEntry[]): void {
    if (this.disposed) return;
    this.compare = entries;
    this.auxDirty = true; // los superpuestos se ocultan o vuelven
    if (this.raw.length > 0) this.renderAll(false);
  }

  /**
   * Funde una cotización en vivo con la última vela de un símbolo comparado y actualiza su serie.
   * Devuelve `false` si no hizo nada (símbolo sin serie, o cotización de otra vela).
   */
  applyCompareQuote(symbol: string, quote: Pick<Quote, 'price' | 'updatedAt'>): boolean {
    if (this.disposed) return false;
    const series = this.compareSeries.find((item) => item.entry.symbol === symbol);
    const index = (series?.raw.length ?? 0) - 1;
    const last = series?.raw[index];
    if (!series || !last) return false;
    const merged = mergeQuote(last, quote, this.interval);
    const lastPlaced = series.placed[series.placed.length - 1];
    if (!merged || lastPlaced?.index !== index) return false;

    series.raw[index] = merged;
    const percent = percentFromBase(merged.close, series.base);
    series.percents[series.percents.length - 1] = percent;
    series.api.update(pointOf(lastPlaced.time, percent));
    this.emit();
    return true;
  }

  /**
   * Los indicadores activos (se pueden tener varios del mismo tipo). Se calculan siempre con las
   * velas REALES, también en Heikin-Ashi. Cada cambio vuelve a crear sus series.
   */
  setIndicators(instances: readonly IndicatorInstance[]): void {
    if (this.disposed) return;
    this.layer.setInstances(instances);
    this.auxDirty = true;
    if (this.raw.length > 0) {
      this.renderAuxiliary();
      this.emit();
    }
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
    this.baseline = null; // su línea base se fue con la serie vieja
    // La serie nueva quedaría por encima de los indicadores superpuestos: se vuelven a crear.
    this.auxDirty = true;
    this.renderAll(false);
  }

  /**
   * Sustituye todas las velas (carga inicial o cambio de intervalo o rango) y las encuadra.
   * `visibleStart` es la posición de la primera vela visible: las anteriores son el calentamiento
   * de los indicadores (se pidieron para que sean válidos desde la primera visible) y quedan
   * fuera de la vista, a un desplazamiento de distancia.
   */
  setData(
    candles: readonly Candle[],
    interval: Timeframe,
    visibleStart = 0,
    keepView = false,
  ): void {
    if (this.disposed) return;
    // Con `keepView` (se vuelve a pedir lo mismo con más velas) se conserva el zoom y el
    // desplazamiento si el rango que se veía sigue dentro de los datos nuevos.
    const range = keepView ? this.chart.timeScale().getVisibleRange() : null;
    const previous =
      range && typeof range.from === 'number' && typeof range.to === 'number'
        ? { from: range.from, to: range.to }
        : null;
    this.raw = [...candles];
    this.interval = interval;
    this.auxDirty = true;
    this.visibleStart = Math.max(0, Math.min(visibleStart, Math.max(0, candles.length - 1)));
    this.renderAll(true, this.visibleStart, previous);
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
    this.layer.refresh(this.layerContext(), start);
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
    this.layer.refresh(this.layerContext(), index);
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
  private renderAll(
    fit: boolean,
    visibleStart = 0,
    previous: { from: number; to: number } | null = null,
  ): void {
    const main = this.main;
    if (!main) return;
    if (this.chartType === 'heikin-ashi') this.ha = heikinAshi(this.raw);

    this.placed = placeCandles(this.raw, this.interval, this.timeZone);
    this.indexByTime = new Map(this.placed.map(({ time, index }) => [time, index]));
    this.hoverIndex = null;
    this.hoverTime = null;

    this.chart.timeScale().applyOptions({ timeVisible: isIntraday(this.interval) });
    this.applyDecimals();
    main.setData(this.placed.map(({ time, index }) => ({ time, candle: this.mainCandle(index) })));
    this.renderAuxiliary();
    this.renderCompare();
    if (fit) this.showFrom(visibleStart, previous);
    this.emit();
  }

  /** La vela de la serie principal: con comparación, su cierre pasa a ser el % desde la base. */
  private mainCandle(index: number): Candle {
    const candle = this.displayCandle(index);
    if (!this.comparing) return candle;
    const percent = percentFromBase(candle.close, baseClose(this.raw, this.visibleStart));
    return { ...candle, close: percent ?? 0 };
  }

  private get comparing(): boolean {
    return this.compare.length > 0;
  }

  /**
   * Crea de nuevo las series de los símbolos comparados con velas, normalizadas a % desde el
   * cierre de su primera vela visible, y la línea base en 0 %. Cada una usa sus propias velas y
   * su propio horario: el eje de tiempo es la unión de todos.
   */
  private renderCompare(): void {
    for (const series of this.compareSeries) this.chart.removeSeries(series.api);
    this.compareSeries = [];

    for (const entry of this.compare) {
      if (!entry.candles || entry.candles.length === 0) continue;
      const raw = [...entry.candles];
      const placed = placeCandles(raw, this.interval, this.timeZone);
      const base = baseClose(raw, entry.visibleStart);
      const percents = placed.map(({ index }) =>
        percentFromBase((raw[index] as Candle).close, base),
      );
      const api = this.chart.addSeries(
        LineSeries,
        {
          color: seriesColor(this.theme.palette, entry.slot),
          lineWidth: 2,
          priceFormat: PERCENT_PRICE_FORMAT,
          priceLineVisible: false,
          lastValueVisible: true,
          crosshairMarkerVisible: false,
        },
        0,
      );
      api.setData(placed.map(({ time }, position) => pointOf(time, percents[position] ?? null)));
      this.compareSeries.push({
        entry,
        raw,
        placed,
        base,
        times: placed.map(({ time }) => time),
        percents,
        api,
      });
    }

    // Línea base en 0 %, solo mientras se compara.
    const main = this.main;
    if (this.baseline && (!this.comparing || this.baseline.series !== main?.api))
      this.dropBaseline();
    if (this.comparing && main && !this.baseline) {
      const line = main.api.createPriceLine({
        price: 0,
        color: withAlpha(this.theme.text, 0.6),
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
        title: '',
      });
      this.baseline = { series: main.api, line };
    }
  }

  private dropBaseline(): void {
    if (!this.baseline) return;
    this.baseline.series.removePriceLine(this.baseline.line);
    this.baseline = null;
  }

  /** Primer y último instante de todas las series (la principal y las comparadas). */
  private timeBounds(): { first: number; last: number } {
    const firsts = [this.placed[0]?.time, ...this.compareSeries.map((s) => s.times[0])];
    const lasts = [
      this.placed[this.placed.length - 1]?.time,
      ...this.compareSeries.map((s) => s.times[s.times.length - 1]),
    ];
    const numbers = (list: Array<number | undefined>) =>
      list.filter((v): v is number => v !== undefined);
    return { first: Math.min(...numbers(firsts)), last: Math.max(...numbers(lasts)) };
  }

  /**
   * Encuadra el eje de tiempo. Si había un rango visible (`previous`) y sigue dentro de los datos,
   * se conserva. Si no: todas las velas o, con calentamiento, desde la primera visible. Con
   * comparación se encuadra por instantes, no por posición: las series tienen horarios distintos y
   * las posiciones del eje son las de la unión de todas.
   */
  private showFrom(visibleStart: number, previous: { from: number; to: number } | null): void {
    const scale = this.chart.timeScale();
    if (previous) {
      const { first, last } = this.timeBounds();
      if (previous.from >= first && previous.to <= last) {
        scale.setVisibleRange({ from: utc(previous.from), to: utc(previous.to) });
        return;
      }
    }
    const position = this.placed.findIndex(({ index }) => index >= visibleStart);
    if (visibleStart <= 0 || position <= 0) {
      scale.fitContent();
      return;
    }
    if (this.comparing) {
      scale.setVisibleRange({
        from: utc((this.placed[position] as PlacedCandle).time),
        to: utc(this.timeBounds().last),
      });
      return;
    }
    scale.setVisibleLogicalRange({
      from: position - 0.5,
      to: this.placed.length - 1 + RIGHT_OFFSET,
    });
  }

  /**
   * El volumen y los indicadores. Si algo los afecta (cambió el tema, los indicadores, el tipo de
   * gráfico, el intervalo o si hay volumen) se quitan y se vuelven a crear en orden: primero el
   * volumen (panel 1) y luego los indicadores. Sus paneles tienen números consecutivos, así que no
   * se pueden insertar ni quitar uno suelto. Si no, solo se actualizan los datos.
   */
  private renderAuxiliary(): void {
    const wantVolume = hasVolume(this.raw);
    const context = this.layerContext();
    if (this.auxDirty || wantVolume !== (this.volume !== null)) {
      this.layer.clear();
      if (this.volume) {
        this.chart.removeSeries(this.volume);
        this.volume = null;
      }
      if (wantVolume) {
        this.volume = this.chart.addSeries(
          HistogramSeries,
          { priceFormat: VOLUME_PRICE_FORMAT, lastValueVisible: false, priceLineVisible: false },
          VOLUME_PANE,
        );
      }
      const panels = this.layer.build(context, wantVolume ? VOLUME_PANE + 1 : VOLUME_PANE);
      this.applyStretch(panels);
      this.auxDirty = false;
    } else {
      this.layer.reload(context);
    }
    this.volume?.setData(this.placed.map((placed) => this.volumePoint(placed)));
  }

  /** El precio es el protagonista: el volumen pesa 1/4 de él y cada indicador, poco más. */
  private applyStretch(panelPanes: readonly number[]): void {
    const panes = this.chart.panes();
    panes[0]?.setStretchFactor(PRICE_PANE_STRETCH);
    if (this.volume) panes[VOLUME_PANE]?.setStretchFactor(1);
    for (const index of panelPanes) panes[index]?.setStretchFactor(INDICATOR_PANE_STRETCH);
  }

  private layerContext(): LayerContext {
    const close = this.raw[this.raw.length - 1]?.close;
    return {
      raw: this.raw,
      placed: this.placed,
      interval: this.interval,
      theme: this.theme,
      decimals: close === undefined ? 2 : priceDecimals(close, this.instrument),
      comparing: this.comparing,
    };
  }

  private applyDecimals(): void {
    // Al comparar, el eje es un porcentaje; si no, un precio con los decimales del instrumento.
    if (this.comparing) {
      this.main?.applyFormat(PERCENT_PRICE_FORMAT);
      return;
    }
    const close = this.raw[this.raw.length - 1]?.close;
    if (close === undefined) return;
    this.main?.applyFormat(customPriceFormat(priceDecimals(close, this.instrument)));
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

    main.update({ time, candle: this.mainCandle(index) }, historical);
    this.volume?.update(this.volumePoint({ time, index }), historical || undefined);
  }

  private emit(): void {
    const last = this.raw[this.raw.length - 1] ?? null;
    const index = this.hoverIndex ?? this.raw.length - 1;
    this.onSnapshot({
      legend: legendAt(this.raw, index),
      // La primera vela VISIBLE (no la de calentamiento): de ella parte el cambio del periodo.
      first: this.raw[this.visibleStart] ?? null,
      last,
      count: this.raw.length,
      hasVolume: this.volume !== null,
      indicatorValues: this.layer.readouts(index),
      indicatorColors: this.layer.colors(),
      mainPercent: this.comparing
        ? percentFromBase(legendCloseOf(this.raw, index), baseClose(this.raw, this.visibleStart))
        : null,
      compareValues: Object.fromEntries(
        this.compareSeries.map((s) => [
          s.entry.symbol,
          percentAt(s.times, s.percents, this.hoverTime),
        ]),
      ),
      compareColors: Object.fromEntries(
        this.compareSeries.map((s) => [
          s.entry.symbol,
          seriesColor(this.theme.palette, s.entry.slot),
        ]),
      ),
    });
  }
}
