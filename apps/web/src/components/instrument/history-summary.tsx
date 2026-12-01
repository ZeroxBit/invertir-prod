import type { InstrumentType } from '@invertir/shared';
import { PriceChange } from '@/components/ui';
import { formatPrice, formatSessionDate, formatVolume } from '@/lib/format';
import type { PeriodSummary } from './lib/history';

export interface HistorySummaryProps {
  summary: PeriodSummary;
  symbol: string;
  currency: string;
  type: InstrumentType;
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border bg-surface px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular mt-0.5 text-sm font-medium">{children}</dd>
    </div>
  );
}

/**
 * Resumen del periodo que muestra la tabla: cambio (de la apertura de la primera vela al último
 * cierre), máximo y mínimo con su fecha, y volumen medio por vela (oculto si no hay volumen).
 */
export function HistorySummary({ summary, symbol, currency, type }: HistorySummaryProps) {
  const money = (value: number) => formatPrice(value, currency, { symbol, type });

  return (
    <dl aria-label="Resumen del periodo" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Item label="Cambio en el periodo">
        <PriceChange changePercent={summary.changePercent} show="percent" />
      </Item>
      <Item label="Máximo">
        {money(summary.high.value)}
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          {formatSessionDate(summary.high.time)}
        </span>
      </Item>
      <Item label="Mínimo">
        {money(summary.low.value)}
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          {formatSessionDate(summary.low.time)}
        </span>
      </Item>
      {summary.averageVolume !== null && (
        <Item label="Volumen medio">{formatVolume(summary.averageVolume)}</Item>
      )}
    </dl>
  );
}
