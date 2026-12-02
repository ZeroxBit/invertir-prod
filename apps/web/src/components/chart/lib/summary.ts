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
  /** Nombres de los indicadores activos ("SMA 20"), si los hay. */
  indicators?: readonly string[];
  /** Símbolos que se comparan con el principal (el eje es entonces un porcentaje). */
  compared?: readonly string[];
}

/**
 * Resumen del gráfico para lectores de pantalla (`aria-label` del contenedor, que es un
 * `role="img"`): símbolo, tipo, intervalo, último cierre y cambio del periodo (de la apertura de la
 * primera vela al último cierre) y los indicadores activos.
 */
export function describeChart({
  symbol,
  interval,
  chartType,
  currency,
  type,
  first,
  last,
  indicators = [],
  compared = [],
}: ChartSummaryInput): string {
  const head = `Gráfico de ${symbol}: ${CHART_TYPE_LABELS[chartType].toLowerCase()} de ${INTERVAL_NAMES[interval]}`;
  if (!first || !last) return `${head}. Sin datos.`;
  const change = percentChange(first.open, last.close);
  const price = formatPrice(last.close, currency, { type, symbol });
  const text =
    change === null
      ? `${head}. Último cierre: ${price}.`
      : `${head}. Último cierre: ${price}. Cambio del periodo: ${formatPercent(change)}.`;
  const withIndicators =
    indicators.length > 0 ? `${text} Indicadores: ${indicators.join(', ')}.` : text;
  return compared.length > 0
    ? `${withIndicators} Comparado con ${compared.join(', ')}: el eje es el cambio en porcentaje.`
    : withIndicators;
}
