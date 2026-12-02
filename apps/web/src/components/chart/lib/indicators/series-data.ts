import type { PlacedCandle } from '../time-zone';
import { withAlpha } from '../colors';
import type { OutputLine } from './compute';

/** Un punto de una serie de indicador: sin `value` es un hueco (el gráfico no dibuja nada). */
export interface IndicatorPoint {
  /** `time` de dibujo (el mismo que el de la vela). */
  time: number;
  value?: number;
  color?: string;
}

/** Colores con los que se pinta una línea según su papel. */
export interface LineColors {
  primary: string;
  secondary: string;
  positive: string;
  negative: string;
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Color de la barra de un histograma con signo (el del MACD): verde si es positiva y rojo si es
 * negativa, y más intenso cuando la barra crece en valor absoluto que cuando se acorta (como en
 * TradingView, así se ve el impulso).
 */
export function histogramColor(
  value: number,
  previous: number | null | undefined,
  positive: string,
  negative: string,
): string {
  const growing = !isNumber(previous) || Math.abs(value) >= Math.abs(previous);
  const base = value >= 0 ? positive : negative;
  return withAlpha(base, growing ? 0.9 : 0.45);
}

/**
 * Convierte una serie del indicador en los puntos del gráfico, uno por vela colocada. Un valor
 * `null` (arranque, entrada no válida) o no finito es un hueco: nunca se dibuja un 0 falso.
 */
export function buildPoints(
  line: OutputLine,
  placed: readonly PlacedCandle[],
  colors: LineColors,
): IndicatorPoint[] {
  return placed.map((candle) => pointAt(line, candle, colors));
}

/** El punto de una vela colocada. */
export function pointAt(
  line: OutputLine,
  candle: PlacedCandle,
  colors: LineColors,
): IndicatorPoint {
  const value = line.values[candle.index];
  if (!isNumber(value)) return { time: candle.time };

  if (line.shape === 'histogram') {
    if (line.role === 'histogram') {
      return {
        time: candle.time,
        value,
        color: histogramColor(
          value,
          line.values[candle.index - 1],
          colors.positive,
          colors.negative,
        ),
      };
    }
    // Histograma de un solo signo (Bull/Bear Power): del color de su papel, algo atenuado.
    return {
      time: candle.time,
      value,
      color: withAlpha(line.role === 'negative' ? colors.negative : colors.positive, 0.7),
    };
  }
  return { time: candle.time, value };
}

/** Color de una línea según su papel (el histograma con signo se colorea punto a punto). */
export function lineColor(line: OutputLine, colors: LineColors): string {
  switch (line.role) {
    case 'secondary':
      return colors.secondary;
    case 'positive':
      return colors.positive;
    case 'negative':
      return colors.negative;
    default:
      return colors.primary;
  }
}
