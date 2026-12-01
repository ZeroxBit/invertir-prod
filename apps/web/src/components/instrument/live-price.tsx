'use client';

import type { InstrumentDetail } from '@invertir/shared';
import { FlashOnChange, PriceChange } from '@/components/ui';
import { formatPrice } from '@/lib/format';
import { LocalTime } from '@/lib/local-time';
import { useLiveQuote } from '@/lib/realtime';

export interface LivePriceProps {
  /** Instrumento tal como lo devolvió la API (su `quote` es la cotización inicial). */
  instrument: Pick<InstrumentDetail, 'symbol' | 'currency' | 'type' | 'quote'>;
}

/**
 * Precio en vivo de la cabecera de la ficha: precio grande, cambio y porcentaje, y cuándo se
 * actualizó (en la zona horaria del navegador). Parte de la cotización con la que se pintó la
 * página y se actualiza sola por WebSocket; cada cambio destella en verde o rojo. Sin cotización
 * lo dice.
 */
export function LivePrice({ instrument }: LivePriceProps) {
  const { symbol, currency, type } = instrument;
  const quote = useLiveQuote(symbol, instrument.quote);

  if (!quote) {
    return <p className="text-sm text-muted-foreground sm:text-right">Sin cotización disponible</p>;
  }

  const options = { symbol, type };
  return (
    <div className="sm:text-right" data-testid="live-price">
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
        Actualizado: <LocalTime iso={quote.updatedAt} />
      </p>
    </div>
  );
}
