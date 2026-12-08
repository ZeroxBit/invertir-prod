'use client';

import type { OverviewItem } from '@invertir/shared';
import Link from 'next/link';
import { FlashOnChange, PriceChange, Td, Tr } from '@/components/ui';
import { formatPrice, formatVolume } from '@/lib/format';
import { instrumentHref } from '@/lib/links';
import { priceOptions } from '@/lib/markets/sections';
import { useLiveQuote } from '@/lib/realtime';
import { SYMBOL_LINK, VOLUME_COLUMN } from './columns';

export interface MoverRowProps {
  item: OverviewItem;
  /** Añade la columna de volumen (la lista de "Más negociadas"). */
  showVolume?: boolean;
}

/** Fila compacta de una lista de movers, con la cotización en vivo. */
export function MoverRow({ item, showVolume = false }: MoverRowProps) {
  const { instrument } = item;
  const quote = useLiveQuote(instrument.symbol, item.quote);
  const options = priceOptions(instrument);
  // Los ETF de índices se muestran con el nombre del índice ("S&P 500"); el resto, con su nombre.
  const caption = item.label !== instrument.symbol ? item.label : instrument.name;

  return (
    <Tr hoverable className="[&_td]:py-1.5">
      {/*
        Esta celda se queda con el ancho que sobra (`w-full max-w-0`) y recorta el nombre con puntos
        suspensivos; el símbolo nunca se recorta. Así la tabla cabe en cualquier ancho sin
        desplazarse y sin cortar las cifras.
      */}
      <th scope="row" className="w-full max-w-0 py-1.5 text-left font-normal">
        <Link href={instrumentHref(instrument.symbol)} className={SYMBOL_LINK}>
          {instrument.symbol}
        </Link>
        <div className="truncate text-xs text-muted-foreground">{caption}</div>
        {showVolume && (
          <div className="truncate text-xs text-muted-foreground tabular sm:hidden">
            Vol. {formatVolume(quote?.volume)}
          </div>
        )}
      </th>
      <Td numeric>
        <FlashOnChange value={quote?.price}>
          {formatPrice(quote?.price, undefined, options)}
        </FlashOnChange>
      </Td>
      <Td numeric>
        <FlashOnChange value={quote?.changePercent}>
          <PriceChange changePercent={quote?.changePercent} show="percent" />
        </FlashOnChange>
      </Td>
      {showVolume && (
        <Td numeric className={VOLUME_COLUMN}>
          {formatVolume(quote?.volume)}
        </Td>
      )}
    </Tr>
  );
}
