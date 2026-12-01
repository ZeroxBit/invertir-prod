'use client';

import type { OverviewItem } from '@invertir/shared';
import Link from 'next/link';
import { FlashOnChange, PriceChange, Td, Tr } from '@/components/ui';
import { formatPrice, formatVolume } from '@/lib/format';
import { instrumentHref } from '@/lib/links';
import { priceOptions } from '@/lib/markets/sections';
import { useLiveQuote } from '@/lib/realtime';
import { SYMBOL_LINK } from './columns';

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
      <th scope="row" className="px-3 py-1.5 text-left font-normal">
        <Link href={instrumentHref(instrument.symbol)} className={SYMBOL_LINK}>
          {instrument.symbol}
        </Link>
        <div className="max-w-[9rem] truncate text-xs text-muted-foreground">{caption}</div>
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
      {showVolume && <Td numeric>{formatVolume(quote?.volume)}</Td>}
    </Tr>
  );
}
