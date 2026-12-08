'use client';

import type { InstrumentDetail } from '@invertir/shared';
import { FlashOnChange, PriceChange } from '@/components/ui';
import { formatPrice } from '@/lib/format';
import { QuoteTime, isSessionOnlyTime } from '@/lib/quote-time';
import { useLiveQuote } from '@/lib/realtime';

export interface LivePriceProps {
  /** Instrumento tal como lo devolvió la API (su `quote` es la cotización inicial). */
  instrument: Pick<InstrumentDetail, 'symbol' | 'currency' | 'type' | 'quote'> &
    Partial<Pick<InstrumentDetail, 'tracked' | 'intraday'>>;
}

/**
 * Precio en vivo de la cabecera de la ficha: precio grande, cambio y porcentaje, y cuándo se
 * actualizó (en la zona horaria del navegador). Parte de la cotización con la que se pintó la
 * página y se actualiza sola por WebSocket; cada cambio destella en verde o rojo. Sin cotización
 * lo dice.
 *
 * La hora de la cotización de un instrumento con solo velas diarias (ETF irlandeses) es siempre
 * las 00:00 UTC de su sesión: en vez de una hora local engañosa ("18:00 del día anterior") se
 * muestra "Cierre del <fecha>".
 *
 * Si el instrumento no está en seguimiento (`tracked` es `false`) la cotización es una guardada
 * de hace tiempo y no se actualiza: el precio lo dice ("Última cotización guardada") para que no
 * parezca actual.
 */
export function LivePrice({ instrument }: LivePriceProps) {
  const { symbol, currency, type } = instrument;
  const quote = useLiveQuote(symbol, instrument.quote);

  if (!quote) {
    return <p className="text-sm text-muted-foreground sm:text-right">Sin cotización disponible</p>;
  }

  const options = { symbol, type };
  // Sin seguimiento no llegan cotizaciones nuevas: la que hay es la última que se guardó.
  const saved = instrument.tracked === false;
  const timeContext = {
    symbol,
    type,
    dailyOnly: instrument.intraday === undefined ? undefined : !instrument.intraday,
  };
  const sessionOnly = isSessionOnlyTime(quote.updatedAt, timeContext);
  return (
    <div className="sm:text-right" data-testid="live-price">
      {saved && (
        <p className="mb-0.5 text-xs font-medium text-warning" data-testid="saved-quote">
          Última cotización guardada
        </p>
      )}
      <p className="tabular text-3xl font-bold sm:text-4xl">
        <FlashOnChange value={quote.price}>
          {formatPrice(quote.price, currency, options)}
        </FlashOnChange>
      </p>
      <p className="mt-1 text-base">
        <FlashOnChange value={quote.change}>
          <PriceChange
            change={quote.change}
            changePercent={quote.changePercent}
            price={quote.price}
            {...options}
          />
        </FlashOnChange>
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {saved ? 'Cotización del' : sessionOnly ? 'Cierre del' : 'Actualizado:'}{' '}
        <QuoteTime iso={quote.updatedAt} {...timeContext} />
      </p>
    </div>
  );
}
