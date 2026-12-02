import { SIGNAL_LABELS, type SignalTally } from '@invertir/shared';
import { NO_VALUE, formatNumber } from '@/lib/format';

/**
 * Valor de un oscilador: 2 decimales. Los valores pequeños (el MACD o el ATR de una divisa, como
 * 0.0012) llevan 2 cifras significativas para no quedar como "0.00".
 */
export function formatOscillatorValue(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return NO_VALUE;
  const size = Math.abs(value);
  if (size === 0 || size >= 0.1) return formatNumber(value, { decimals: 2 });
  const decimals = Math.min(8, 1 - Math.floor(Math.log10(size)));
  return formatNumber(value, { decimals });
}

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** "9 compras · 2 ventas · 3 neutrales" (con el singular cuando hay una sola). */
export function describeTally(tally: Pick<SignalTally, 'buy' | 'sell' | 'neutral'>): string {
  return [
    plural(tally.buy, 'compra', 'compras'),
    plural(tally.sell, 'venta', 'ventas'),
    plural(tally.neutral, 'neutral', 'neutrales'),
  ].join(' · ');
}

/** Puntuación con signo y 2 decimales (`+0.62`, `-0.31`, `0.00`). */
export function formatScore(score: number): string {
  if (!Number.isFinite(score) || Math.abs(score) < 0.005) return '0.00';
  const text = formatNumber(score, { decimals: 2 });
  return score > 0 ? `+${text}` : text;
}

/** Texto accesible completo de un velocímetro. */
export function describeGauge(title: string, tally: SignalTally | null): string {
  if (!tally) return `${title}: sin datos suficientes.`;
  return `${title}: ${SIGNAL_LABELS[tally.signal]}. Puntuación ${formatScore(tally.score)} en una escala de -1 (venta fuerte) a 1 (compra fuerte). ${describeTally(tally)}.`;
}
