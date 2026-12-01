'use client';

import type { InstrumentDetail } from '@invertir/shared';
import { useId, type ReactNode } from 'react';
import { Card } from '@/components/ui';
import { formatNumber, formatPrice, formatVolume, NO_VALUE } from '@/lib/format';
import { useLiveQuote } from '@/lib/realtime';
import { hasPositive } from './lib/key-stats';
import { INSTRUMENT_TYPE_LABELS } from './lib/labels';
import { RangeBar } from './range-bar';

function Row({
  label,
  wide = false,
  children,
}: {
  label: string;
  /** El valor es una barra de rango: va debajo de la etiqueta, a todo el ancho. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={
        wide ? 'flex flex-col gap-1.5 py-2.5' : 'flex items-baseline justify-between gap-4 py-2.5'
      }
    >
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className={`tabular min-w-0 text-sm font-medium ${wide ? '' : 'text-right'}`}>
        {children}
      </dd>
    </div>
  );
}

/**
 * Datos clave del resumen, en una lista de definiciones: precio y cierre anterior, rango del día y
 * de 52 semanas (con una barra que marca el precio actual), volumen y volumen medio (ocultos si
 * no hay: divisas y cripto) y los datos fijos del instrumento. El precio, el rango del día y el
 * volumen se actualizan en vivo.
 */
export function KeyStats({ instrument }: { instrument: InstrumentDetail }) {
  const { symbol, currency, type, stats } = instrument;
  const quote = useLiveQuote(symbol, instrument.quote);
  const titleId = useId();
  const money = (value: number | null | undefined) =>
    formatPrice(value, currency, { symbol, type });
  const price = quote?.price;

  return (
    <Card as="section" aria-labelledby={titleId}>
      <h2 id={titleId} className="mb-1 text-base font-semibold">
        Datos clave
      </h2>
      <dl className="divide-y">
        <Row label="Precio">{money(price)}</Row>
        <Row label="Cierre anterior">{money(quote?.previousClose)}</Row>
        {quote && (
          <Row label="Rango del día" wide>
            <RangeBar
              label="Posición del precio en el rango del día"
              low={quote.dayLow}
              high={quote.dayHigh}
              value={quote.price}
              lowLabel={money(quote.dayLow)}
              highLabel={money(quote.dayHigh)}
              valueLabel={money(quote.price)}
            />
          </Row>
        )}
        {stats && (
          <Row label="Rango de 52 semanas" wide>
            <RangeBar
              label="Posición del precio en el rango de 52 semanas"
              low={stats.fiftyTwoWeekLow}
              high={stats.fiftyTwoWeekHigh}
              value={price}
              lowLabel={money(stats.fiftyTwoWeekLow)}
              highLabel={money(stats.fiftyTwoWeekHigh)}
              valueLabel={money(price)}
            />
          </Row>
        )}
        {hasPositive(quote?.volume) && <Row label="Volumen">{formatVolume(quote.volume)}</Row>}
        {hasPositive(stats?.averageVolume30d) && (
          <Row label="Volumen medio (30 sesiones)">{formatVolume(stats.averageVolume30d)}</Row>
        )}
        <Row label="Divisa">{currency || NO_VALUE}</Row>
        <Row label="Bolsa">
          {instrument.micCode
            ? `${instrument.exchange} (${instrument.micCode})`
            : instrument.exchange}
        </Row>
        {instrument.isin && <Row label="ISIN">{instrument.isin}</Row>}
        <Row label="Tipo">{INSTRUMENT_TYPE_LABELS[type]}</Row>
        {stats && <Row label="Sesiones con datos">{formatNumber(stats.sessions)}</Row>}
      </dl>
    </Card>
  );
}
