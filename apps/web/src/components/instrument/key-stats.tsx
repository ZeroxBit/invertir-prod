'use client';

import type { InstrumentDetail } from '@invertir/shared';
import { useId, type ReactNode } from 'react';
import { Card } from '@/components/ui';
import { formatNumber, formatPrice, formatVolume, NO_VALUE } from '@/lib/format';
import { useLiveQuote } from '@/lib/realtime';
import { hasPositive } from './lib/key-stats';
import { INSTRUMENT_TYPE_LABELS } from './lib/labels';
import { KeyStatsRow } from './key-stats-row';
import { RangeBar } from './range-bar';

/**
 * Datos clave del resumen, en una lista de definiciones: precio y cierre anterior, rango del día y
 * de 52 semanas (con una barra que marca el precio actual), volumen y volumen medio (ocultos si
 * no hay: divisas y cripto) y los datos fijos del instrumento. El precio, el rango del día y el
 * volumen se actualizan en vivo. `extraRows` admite filas adicionales (los fundamentales).
 */
export function KeyStats({
  instrument,
  extraRows,
}: {
  instrument: InstrumentDetail;
  /**
   * Filas que se añaden tras los volúmenes y antes de los datos fijos (por ejemplo, los
   * fundamentales de una acción, que llegan en streaming y no retrasan el resto).
   */
  extraRows?: ReactNode;
}) {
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
        <KeyStatsRow label="Precio">{money(price)}</KeyStatsRow>
        <KeyStatsRow label="Cierre anterior">{money(quote?.previousClose)}</KeyStatsRow>
        {quote && (
          <KeyStatsRow label="Rango del día" wide>
            <RangeBar
              label="Posición del precio en el rango del día"
              low={quote.dayLow}
              high={quote.dayHigh}
              value={quote.price}
              lowLabel={money(quote.dayLow)}
              highLabel={money(quote.dayHigh)}
              valueLabel={money(quote.price)}
            />
          </KeyStatsRow>
        )}
        {stats && (
          <KeyStatsRow label="Rango de 52 semanas" wide>
            <RangeBar
              label="Posición del precio en el rango de 52 semanas"
              low={stats.fiftyTwoWeekLow}
              high={stats.fiftyTwoWeekHigh}
              value={price}
              lowLabel={money(stats.fiftyTwoWeekLow)}
              highLabel={money(stats.fiftyTwoWeekHigh)}
              valueLabel={money(price)}
            />
          </KeyStatsRow>
        )}
        {hasPositive(quote?.volume) && (
          <KeyStatsRow label="Volumen">{formatVolume(quote.volume)}</KeyStatsRow>
        )}
        {hasPositive(stats?.averageVolume30d) && (
          <KeyStatsRow label="Volumen medio (30 sesiones)">
            {formatVolume(stats.averageVolume30d)}
          </KeyStatsRow>
        )}
        {extraRows}
        <KeyStatsRow label="Divisa">{currency || NO_VALUE}</KeyStatsRow>
        <KeyStatsRow label="Bolsa">
          {instrument.micCode
            ? `${instrument.exchange} (${instrument.micCode})`
            : instrument.exchange}
        </KeyStatsRow>
        {instrument.isin && <KeyStatsRow label="ISIN">{instrument.isin}</KeyStatsRow>}
        <KeyStatsRow label="Tipo">{INSTRUMENT_TYPE_LABELS[type]}</KeyStatsRow>
        {stats && (
          <KeyStatsRow label="Sesiones con datos">{formatNumber(stats.sessions)}</KeyStatsRow>
        )}
      </dl>
    </Card>
  );
}
