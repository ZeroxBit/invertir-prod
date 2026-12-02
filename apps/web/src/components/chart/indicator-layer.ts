import { fromCandles } from '@invertir/indicators';
import type { Candle, Timeframe } from '@invertir/shared';
import {
  HistogramSeries,
  LineSeries,
  LineStyle,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type UTCTimestamp,
  type WhitespaceData,
} from 'lightweight-charts';
import { secondarySeriesColor, seriesColor, withAlpha, type ChartTheme } from './lib/colors';
import { computeIndicator, type IndicatorOutput, type OutputLine } from './lib/indicators/compute';
import { DEFINITIONS, isOverlay } from './lib/indicators/definitions';
import {
  buildPoints,
  lineColor,
  pointAt,
  type IndicatorPoint,
  type LineColors,
} from './lib/indicators/series-data';
import type { IndicatorInstance } from './lib/indicators/types';
import { customPriceFormat, VOLUME_PRICE_FORMAT } from './lib/price-format';
import type { PlacedCandle } from './lib/time-zone';

/** El valor de una línea de un indicador en una vela (para la leyenda). */
export interface IndicatorReadout {
  key: string;
  /** Texto corto ("MACD", "%K"); vacío si el indicador solo tiene una línea. */
  label: string;
  value: number | null;
}

/** Lo que la capa necesita saber del gráfico en cada llamada. */
export interface LayerContext {
  /** Velas REALES (nunca las de Heikin-Ashi), de la más antigua a la más reciente. */
  raw: readonly Candle[];
  /** Posición de dibujo de cada vela (el índice apunta a `raw`). */
  placed: readonly PlacedCandle[];
  interval: Timeframe;
  theme: ChartTheme;
  /** Decimales del precio del instrumento. */
  decimals: number;
  /** Modo comparación: los indicadores superpuestos al precio se ocultan (el eje es un %). */
  comparing: boolean;
}

/** Cuántas velas del final se actualizan con `update` antes de pasar a `setData` completo. */
const MAX_TAIL = 8;

const utc = (time: number) => time as UTCTimestamp;

const lineData = (point: IndicatorPoint): LineData | WhitespaceData =>
  point.value === undefined
    ? { time: utc(point.time) }
    : { time: utc(point.time), value: point.value };

const histogramData = (point: IndicatorPoint): HistogramData | WhitespaceData =>
  point.value === undefined
    ? { time: utc(point.time) }
    : {
        time: utc(point.time),
        value: point.value,
        ...(point.color ? { color: point.color } : {}),
      };

/** Una serie del gráfico que pinta una línea de un indicador. */
interface LayerSeries {
  api: ISeriesApi<'Line'> | ISeriesApi<'Histogram'>;
  setData(points: IndicatorPoint[]): void;
  update(point: IndicatorPoint, historical: boolean): void;
  /** `time` del último punto enviado (para saber si una actualización es histórica). */
  lastTime: number;
}

interface LayerEntry {
  instance: IndicatorInstance;
  colors: LineColors;
  /** `null` si no se calcula con este intervalo (VWAP en diario) o aún no se calculó. */
  output: IndicatorOutput | null;
  series: LayerSeries[];
}

/**
 * Los indicadores del gráfico: crea sus series (superpuestas al precio o en paneles propios),
 * las calcula con `@invertir/indicators` sobre las velas REALES y las mantiene al día cuando
 * cambia la última vela. Un recálculo completo es barato (todos los indicadores de 5000 velas, en
 * unos 12 ms), así que cada cambio recalcula todo y solo envía al gráfico lo que cambió (los
 * valores anteriores a la última vela no dependen de ella).
 *
 * Con Heikin-Ashi activo el gráfico dibuja velas HA, pero los indicadores siguen calculándose con
 * las reales: así coinciden con los de cualquier otra plataforma.
 */
export class IndicatorLayer {
  private instances: readonly IndicatorInstance[] = [];
  private entries: LayerEntry[] = [];

  constructor(private readonly chart: IChartApi) {}

  setInstances(instances: readonly IndicatorInstance[]): void {
    this.instances = instances;
  }

  /** Quita todas las series del gráfico (un panel que se queda vacío desaparece). */
  clear(): void {
    for (const entry of this.entries) {
      for (const series of entry.series) this.chart.removeSeries(series.api);
    }
    this.entries = [];
  }

  /**
   * Crea las series de todos los indicadores y les envía los datos. Los superpuestos van en el
   * panel del precio (0) y cada indicador con panel propio en uno nuevo, desde `firstPane`.
   * Devuelve los índices de los paneles creados.
   */
  build(context: LayerContext, firstPane: number): number[] {
    this.clear();
    const { data, times } = this.inputs(context);
    const panes: number[] = [];
    let nextPane = firstPane;

    for (const instance of this.instances) {
      const colors = lineColors(instance, context.theme);
      const output = this.compute1(instance, data, times, context);
      const entry: LayerEntry = { instance, colors, output, series: [] };
      this.entries.push(entry);
      if (!output) continue;

      const pane = isOverlay(instance.kind) ? 0 : nextPane++;
      if (pane > 0) panes.push(pane);
      for (const line of output.lines) {
        entry.series.push(this.createSeries(instance, line, pane, colors, context));
      }
      this.addReferenceLines(entry, context.theme);
      this.sendAll(entry, context);
    }
    return panes;
  }

  /** Recalcula todos los indicadores y vuelve a enviar todos los datos (nuevas velas). */
  reload(context: LayerContext): void {
    this.compute(context);
    for (const entry of this.entries) this.sendAll(entry, context);
  }

  /**
   * Recalcula todos los indicadores tras cambiar las velas desde `fromIndex` (la última por una
   * cotización, o varias por la petición periódica) y envía solo esos puntos con `update`. Si el
   * cambio es antiguo (una corrección lejos del final), envía todo.
   */
  refresh(context: LayerContext, fromIndex: number): void {
    this.compute(context);
    const tail = context.placed.filter((candle) => candle.index >= fromIndex);
    const recent = context.raw.length - fromIndex <= MAX_TAIL;
    for (const entry of this.entries) {
      if (!recent) {
        this.sendAll(entry, context);
        continue;
      }
      entry.output?.lines.forEach((line, position) => {
        const series = entry.series[position];
        if (!series) return;
        for (const candle of tail) {
          const point = pointAt(line, candle, entry.colors);
          series.update(point, candle.time < series.lastTime);
        }
      });
    }
  }

  /** Valor de cada línea de cada indicador en la vela `index` (para los chips de la leyenda). */
  readouts(index: number): Record<string, IndicatorReadout[]> {
    return Object.fromEntries(
      this.entries.map((entry) => [
        entry.instance.id,
        (entry.output?.lines ?? []).map((line) => ({
          key: line.key,
          label: line.label,
          value: line.values[index] ?? null,
        })),
      ]),
    );
  }

  /** Color principal de cada indicador (el punto de su chip). */
  colors(): Record<string, string> {
    return Object.fromEntries(
      this.entries.map((entry) => [entry.instance.id, entry.colors.primary]),
    );
  }

  private inputs(context: LayerContext) {
    return {
      data: fromCandles(context.raw),
      times: context.raw.map((candle) => candle.time),
    };
  }

  /** Calcula un indicador, salvo un superpuesto mientras se compara (queda oculto). */
  private compute1(
    instance: IndicatorInstance,
    data: ReturnType<IndicatorLayer['inputs']>['data'],
    times: readonly number[],
    context: LayerContext,
  ): IndicatorOutput | null {
    if (context.comparing && isOverlay(instance.kind)) return null;
    return computeIndicator(instance, data, times, context.interval);
  }

  private compute(context: LayerContext): void {
    const { data, times } = this.inputs(context);
    for (const entry of this.entries) {
      entry.output = this.compute1(entry.instance, data, times, context);
    }
  }

  private sendAll(entry: LayerEntry, context: LayerContext): void {
    entry.output?.lines.forEach((line, position) => {
      entry.series[position]?.setData(buildPoints(line, context.placed, entry.colors));
    });
  }

  private createSeries(
    instance: IndicatorInstance,
    line: OutputLine,
    pane: number,
    colors: LineColors,
    context: LayerContext,
  ): LayerSeries {
    const definition = DEFINITIONS[instance.kind];
    const format =
      definition.format === 'volume'
        ? VOLUME_PRICE_FORMAT
        : customPriceFormat(definition.format === 'price' ? context.decimals : 2);
    const range = definition.fixedRange;
    const common = {
      priceFormat: format,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
      // El último valor en el eje solo se muestra en la línea principal de un panel.
      lastValueVisible: pane > 0 && line.role === 'primary' && line.shape !== 'histogram',
      ...(range
        ? {
            autoscaleInfoProvider: () => ({
              priceRange: { minValue: range.min, maxValue: range.max },
            }),
          }
        : {}),
    };

    // En un panel pequeño el margen por defecto (20 % arriba) desperdicia espacio y un eje de 0 a 100
    // acaba en "120": se ajustan los márgenes de la escala del panel.
    const margins = range ? { top: 0.06, bottom: 0.06 } : { top: 0.12, bottom: 0.12 };
    const fit = (api: ISeriesApi<'Line'> | ISeriesApi<'Histogram'>) => {
      if (pane > 0) api.priceScale().applyOptions({ scaleMargins: margins });
    };

    if (line.shape === 'histogram') {
      const api = this.chart.addSeries(HistogramSeries, { ...common, base: 0 }, pane);
      fit(api);
      return {
        api,
        lastTime: -Infinity,
        setData(points) {
          api.setData(points.map(histogramData));
          this.lastTime = points[points.length - 1]?.time ?? -Infinity;
        },
        update(point, historical) {
          api.update(histogramData(point), historical || undefined);
          this.lastTime = Math.max(this.lastTime, point.time);
        },
      };
    }

    const color = lineColor(line, colors);
    const api = this.chart.addSeries(
      LineSeries,
      line.shape === 'dots'
        ? { ...common, color, lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 2 }
        : {
            ...common,
            color,
            lineWidth: line.role === 'primary' && line.shape === 'line' ? 2 : 1,
            lineStyle: line.shape === 'dashed' ? LineStyle.Dashed : LineStyle.Solid,
          },
      pane,
    );
    fit(api);
    return {
      api,
      lastTime: -Infinity,
      setData(points) {
        api.setData(points.map(lineData));
        this.lastTime = points[points.length - 1]?.time ?? -Infinity;
      },
      update(point, historical) {
        api.update(lineData(point), historical || undefined);
        this.lastTime = Math.max(this.lastTime, point.time);
      },
    };
  }

  /** Líneas de referencia del panel (RSI: 30 y 70), en la primera serie. */
  private addReferenceLines(entry: LayerEntry, theme: ChartTheme): void {
    const first = entry.series[0]?.api;
    if (!first) return;
    for (const price of DEFINITIONS[entry.instance.kind].referenceLines) {
      first.createPriceLine({
        price,
        color: withAlpha(theme.text, 0.6),
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
        title: '',
      });
    }
  }
}

/** Colores de las líneas de un indicador: los de su posición en la paleta y el verde/rojo del tema. */
function lineColors(instance: IndicatorInstance, theme: ChartTheme): LineColors {
  return {
    primary: seriesColor(theme.palette, instance.slot),
    secondary: secondarySeriesColor(theme.palette, instance.slot),
    positive: theme.up,
    negative: theme.down,
  };
}
