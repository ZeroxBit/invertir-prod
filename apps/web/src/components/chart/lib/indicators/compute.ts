import type { Timeframe } from '@invertir/shared';
import {
  adx,
  atr,
  bollinger,
  bullBearPower,
  cci,
  ema,
  macd,
  obv,
  parabolicSar,
  roc,
  rsi,
  sma,
  stochRsi,
  stochastic,
  ultimateOscillator,
  vwap,
  williamsR,
  wma,
  type OhlcvArrays,
} from '@invertir/indicators';
import { isApplicable } from './definitions';
import type { IndicatorInstance } from './types';

/** Qué color lleva una línea: el del indicador, su segundo color o el verde/rojo del tema. */
export type LineRole = 'primary' | 'secondary' | 'positive' | 'negative' | 'histogram';

/** Cómo se dibuja: línea continua o discontinua, puntos (SAR) o histograma. */
export type LineShape = 'line' | 'dashed' | 'dots' | 'histogram';

/** Una serie de un indicador, alineada vela a vela con las velas de entrada. */
export interface OutputLine {
  key: string;
  /** Texto corto de la línea en la leyenda ("MACD", "%K"); vacío si el indicador solo tiene una. */
  label: string;
  role: LineRole;
  shape: LineShape;
  /** Un valor por vela (`null` donde no hay: arranque o entrada no válida). */
  values: (number | null)[];
}

export interface IndicatorOutput {
  lines: OutputLine[];
}

const line = (
  key: string,
  label: string,
  values: (number | null)[],
  role: LineRole = 'primary',
  shape: LineShape = 'line',
): OutputLine => ({ key, label, role, shape, values });

/**
 * Calcula un indicador sobre las velas REALES (nunca las de Heikin-Ashi) con `@invertir/indicators`.
 * Cada serie tiene la longitud de las velas. Devuelve `null` si el indicador no se puede calcular
 * con este intervalo (el VWAP con velas diarias).
 *
 * `times` son los `time` de las velas en segundos Unix (UTC); el VWAP los usa para reiniciarse en
 * cada día.
 */
export function computeIndicator(
  instance: IndicatorInstance,
  data: OhlcvArrays,
  times: readonly number[],
  interval: Timeframe,
): IndicatorOutput | null {
  if (!isApplicable(instance.kind, interval)) return null;
  const { params } = instance;
  const n = (key: string): number => params[key] ?? 0;
  const { high, low, close, volume } = data;

  switch (instance.kind) {
    case 'sma':
      return { lines: [line('value', '', sma(close, n('period')))] };
    case 'ema':
      return { lines: [line('value', '', ema(close, n('period')))] };
    case 'wma':
      return { lines: [line('value', '', wma(close, n('period')))] };
    case 'bollinger': {
      const bands = bollinger(close, n('period'), n('mult'));
      return {
        lines: [
          line('upper', 'Sup.', bands.upper),
          line('middle', 'Med.', bands.middle, 'primary', 'dashed'),
          line('lower', 'Inf.', bands.lower),
        ],
      };
    }
    case 'vwap': {
      // Una sesión por día UTC: las de EE.UU. caben en un día UTC y las 24 h, se parten a las 00:00.
      const sessions = times.map((time) => Math.floor(time / 86_400));
      return { lines: [line('value', '', vwap(high, low, close, volume, sessions))] };
    }
    case 'psar':
      return {
        lines: [line('value', '', parabolicSar(high, low, n('step'), n('max')), 'primary', 'dots')],
      };
    case 'rsi':
      return { lines: [line('value', '', rsi(close, n('period')))] };
    case 'macd': {
      const result = macd(close, n('fast'), n('slow'), n('signal'));
      return {
        lines: [
          line('histogram', 'Hist.', result.histogram, 'histogram', 'histogram'),
          line('macd', 'MACD', result.macd),
          line('signal', 'Señal', result.signal, 'secondary'),
        ],
      };
    }
    case 'stochastic': {
      const result = stochastic(high, low, close, n('kPeriod'), n('kSmooth'), n('dSmooth'));
      return { lines: [line('k', '%K', result.k), line('d', '%D', result.d, 'secondary')] };
    }
    case 'stochrsi': {
      const result = stochRsi(close, n('rsiPeriod'), n('stochPeriod'), n('kSmooth'), n('dSmooth'));
      return { lines: [line('k', '%K', result.k), line('d', '%D', result.d, 'secondary')] };
    }
    case 'atr':
      return { lines: [line('value', '', atr(high, low, close, n('period')))] };
    case 'adx': {
      const result = adx(high, low, close, n('period'));
      return {
        lines: [
          line('adx', 'ADX', result.adx),
          line('plusDi', '+DI', result.plusDi, 'positive'),
          line('minusDi', '-DI', result.minusDi, 'negative'),
        ],
      };
    }
    case 'cci':
      return { lines: [line('value', '', cci(high, low, close, n('period')))] };
    case 'williamsr':
      return { lines: [line('value', '', williamsR(high, low, close, n('period')))] };
    case 'roc':
      return { lines: [line('value', '', roc(close, n('period')))] };
    case 'obv':
      return { lines: [line('value', '', obv(close, volume))] };
    case 'uo':
      return {
        lines: [line('value', '', ultimateOscillator(high, low, close, n('p1'), n('p2'), n('p3')))],
      };
    case 'bbp': {
      const result = bullBearPower(high, low, close, n('period'));
      return {
        lines: [
          line('bull', 'Alcista', result.bull, 'positive', 'histogram'),
          line('bear', 'Bajista', result.bear, 'negative', 'histogram'),
        ],
      };
    }
  }
}
