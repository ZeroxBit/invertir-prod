import type { InstrumentType, Timeframe } from '@invertir/shared';
import type { ReactNode } from 'react';
import { PriceChange } from '@/components/ui';
import { formatPrice, formatVolume } from '@/lib/format';
import { formatCandleTime } from './lib/axis-format';
import type { LegendData } from './lib/legend';

export interface ChartLegendProps {
  /** Vela bajo el cursor o, sin cursor, la última; `null` mientras no hay datos. */
  legend: LegendData | null;
  interval: Timeframe;
  symbol: string;
  currency: string;
  type: InstrumentType;
  /** Si hay volumen que mostrar (no lo hay en divisas ni en cripto). */
  showVolume: boolean;
  /** Zona horaria con la que se muestra la hora de las velas intradía. */
  timeZone?: string;
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular">{children}</dd>
    </div>
  );
}

/**
 * Leyenda del gráfico: fecha, apertura, máximo, mínimo, cierre, volumen y cambio de la vela bajo
 * el cursor (por defecto, la última). Los precios van con `formatPrice` y en el color de la vela.
 */
export function ChartLegend({
  legend,
  interval,
  symbol,
  currency,
  type,
  showVolume,
  timeZone,
}: ChartLegendProps) {
  // Se reserva el alto aunque no haya datos: la leyenda no empuja el gráfico al aparecer.
  if (!legend) return <div aria-hidden="true" className="min-h-[4.5rem] sm:min-h-6" />;

  const price = (value: number) => formatPrice(value, currency, { type, symbol });
  // O/H/L/C llevan el color de la vela (cierre sobre o bajo la apertura, como en el gráfico); el
  // cambio lleva el suyo, contra el cierre anterior: un hueco al alza puede dejar una vela roja.
  const color = legend.close >= legend.open ? 'text-positive' : 'text-negative';

  return (
    <dl className="flex min-h-[4.5rem] flex-wrap content-start items-baseline gap-x-4 gap-y-0.5 text-xs sm:min-h-6">
      <div className="tabular font-medium">{formatCandleTime(legend.time, interval, timeZone)}</div>
      <Item label="Apertura">
        <span className={color}>{price(legend.open)}</span>
      </Item>
      <Item label="Máx.">
        <span className={color}>{price(legend.high)}</span>
      </Item>
      <Item label="Mín.">
        <span className={color}>{price(legend.low)}</span>
      </Item>
      <Item label="Cierre">
        <span className={color}>{price(legend.close)}</span>
      </Item>
      {showVolume && (
        <Item label="Vol.">
          <span>{formatVolume(legend.volume)}</span>
        </Item>
      )}
      <Item label="Cambio">
        <PriceChange
          change={legend.change}
          changePercent={legend.changePercent}
          price={legend.close}
          symbol={symbol}
          type={type}
        />
      </Item>
    </dl>
  );
}
