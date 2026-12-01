import type { Candle, InstrumentType, Timeframe } from '@invertir/shared';
import { formatPercent, formatPrice } from '@/lib/format';
import { percentChange } from './legend';
import { CHART_TYPE_LABELS, INTERVAL_NAMES, type ChartType } from './options';

export interface ChartSummaryInput {
  symbol: string;
  interval: Timeframe;
  chartType: ChartType;
  currency: string;
  type: InstrumentType;
  /** Primera y última vela del periodo mostrado (`null` si no hay datos). */
  first: Candle | null;
  last: Candle | null;
}

/**
 * Resumen del gráfico para lectores de pantalla (`aria-label` del contenedor, que es un
 * `role="img"`): símbolo, tipo, intervalo, último cierre y cambio del periodo (de la apertura de la
 * primera vela al último cierre).
 */
export function describeChart({
  symbol,
  interval,
  chartType,
  currency,
  type,
  first,
  last,
}: ChartSummaryInput): string {
  const head = `Gráfico de ${symbol}: ${CHART_TYPE_LABELS[chartType].toLowerCase()} de ${INTERVAL_NAMES[interval]}`;
  if (!first || !last) return `${head}. Sin datos.`;
  const change = percentChange(first.open, last.close);
  const price = formatPrice(last.close, currency, { type, symbol });
  return change === null
    ? `${head}. Último cierre: ${price}.`
    : `${head}. Último cierre: ${price}. Cambio del periodo: ${formatPercent(change)}.`;
}
