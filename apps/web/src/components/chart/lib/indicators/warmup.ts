import { isIntraday, type Timeframe } from '@invertir/shared';
import { INTERVAL_SECONDS } from '../options';
import { DEFINITIONS, candlesPerDay, isApplicable } from './definitions';
import type { IndicatorInstance } from './types';

/** Velas de más que se piden sobre lo estrictamente necesario. */
export const WARMUP_MARGIN = 5;

/**
 * Cantidades de calentamiento posibles. Pedir exactamente las que hacen falta obligaría a volver a
 * pedir las velas cada vez que se añade una media de un periodo algo mayor: se redondea hacia
 * arriba a un escalón, así solo se vuelve a pedir al cambiar de escalón.
 */
export const WARMUP_TIERS = [0, 60, 150, 350, 800, 2000, 5000] as const;

/**
 * Velas anteriores a la primera visible que necesita un indicador para ser válido (y parecido al de
 * otras plataformas) desde esa primera vela: su primera posición válida más lo que tarda en
 * converger si es recursivo. El VWAP, que se reinicia en cada sesión, necesita la jornada
 * completa. Un indicador que no se calcula con este intervalo (VWAP en diario) no necesita nada.
 */
export function instanceWarmup(instance: IndicatorInstance, interval: Timeframe): number {
  if (!isApplicable(instance.kind, interval)) return 0;
  const definition = DEFINITIONS[instance.kind];
  if (instance.kind === 'vwap') return candlesPerDay(interval);
  return Math.max(0, definition.firstValid(instance.params)) + definition.settle(instance.params);
}

/** Calentamiento que exigen todos los indicadores activos: el mayor más un margen (0 si no hay). */
export function requiredWarmup(
  instances: readonly IndicatorInstance[],
  interval: Timeframe,
): number {
  const largest = Math.max(0, ...instances.map((instance) => instanceWarmup(instance, interval)));
  return largest === 0 ? 0 : largest + WARMUP_MARGIN;
}

/** El escalón de calentamiento que cubre `candles` velas (el mayor si se pasa). */
export function warmupTier(candles: number): number {
  return WARMUP_TIERS.find((tier) => tier >= candles) ?? 5000;
}

/**
 * Cuánto tiempo hay que retroceder para conseguir `warmup` velas más: el intervalo por el número de
 * velas, multiplicado por un factor que cuenta los huecos del mercado (noches, fines de semana y
 * festivos: un día de bolsa son ~6,5 h de 24 h). Pedir de más no cuesta nada: la API devuelve las
 * ÚLTIMAS 5000 velas del rango, así que el exceso solo se recorta por el lado antiguo.
 */
export function warmupSeconds(interval: Timeframe, warmup: number): number {
  const factor = isIntraday(interval) ? 6 : interval === '1d' ? 1.6 : 1.1;
  return warmup * INTERVAL_SECONDS[interval] * factor;
}

/** La parte visible de las velas pedidas; el resto (anterior) es calentamiento. */
export interface VisibleSpec {
  /** Primera vela visible: la primera con `time` (segundos) igual o posterior. */
  fromSeconds?: number;
  /** O bien las últimas N velas. */
  lastCount?: number;
}

/**
 * Posición de la primera vela visible entre las recibidas (0 si todas lo son: sin calentamiento, o
 * rango "Máx"). Las anteriores solo sirven para que los indicadores sean válidos desde la primera
 * visible.
 */
export function visibleStartIndex(
  candles: readonly { time: number }[],
  visible: VisibleSpec,
): number {
  if (visible.lastCount !== undefined) return Math.max(0, candles.length - visible.lastCount);
  const from = visible.fromSeconds;
  if (from === undefined) return 0;
  const index = candles.findIndex((candle) => candle.time >= from);
  return index === -1 ? 0 : index;
}
