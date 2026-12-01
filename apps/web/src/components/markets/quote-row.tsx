'use client';

import type { OverviewItem, OverviewSectionId } from '@invertir/shared';
import Link from 'next/link';
import { Badge, FlashOnChange, PriceChange, Sparkline, Td, Tr } from '@/components/ui';
import { formatPrice, formatVolume } from '@/lib/format';
import { instrumentHref } from '@/lib/links';
import { priceCurrency, priceOptions, showsVolume } from '@/lib/markets/sections';
import { useLiveQuote } from '@/lib/realtime';
import { FROM_TABLET, SYMBOL_LINK } from './columns';

export interface QuoteRowProps {
  item: OverviewItem;
  /** Sección a la que pertenece: decide si lleva volumen y cómo se escribe la divisa. */
  sectionId: OverviewSectionId;
}

/**
 * Fila de una tabla de la portada, con la cotización en vivo. Es un componente de cliente por fila:
 * cuando llega una cotización solo se vuelve a renderizar la fila de ese símbolo.
 */
export function QuoteRow({ item, sectionId }: QuoteRowProps) {
  const { instrument } = item;
  const quote = useLiveQuote(instrument.symbol, item.quote);
  const options = priceOptions(instrument);

  return (
    <Tr hoverable>
      <th scope="row" className="px-3 py-2 text-left font-normal">
        <div className="flex items-center gap-1.5">
          <Link href={instrumentHref(instrument.symbol)} className={SYMBOL_LINK}>
            {instrument.symbol}
          </Link>
          {!item.intraday && <Badge className="px-1.5 py-0 text-[0.7rem]">Cierre diario</Badge>}
        </div>
        <div className="max-w-[14rem] truncate text-xs text-muted-foreground sm:max-w-xs">
          {instrument.name}
        </div>
      </th>
      <Td numeric>
        <FlashOnChange value={quote?.price}>
          {formatPrice(quote?.price, priceCurrency(sectionId, instrument.currency), options)}
        </FlashOnChange>
      </Td>
      <Td numeric>
        <FlashOnChange value={quote?.change}>
          <PriceChange change={quote?.change} price={quote?.price} show="change" {...options} />
        </FlashOnChange>
      </Td>
      <Td numeric>
        <FlashOnChange value={quote?.changePercent}>
          <PriceChange changePercent={quote?.changePercent} show="percent" arrow={false} />
        </FlashOnChange>
      </Td>
      <Td className={FROM_TABLET}>
        <div className="flex justify-end">
          <Sparkline values={item.sparkline} className="h-6 w-20" />
        </div>
      </Td>
      {showsVolume(sectionId) && (
        <Td numeric className={FROM_TABLET}>
          {formatVolume(quote?.volume)}
        </Td>
      )}
    </Tr>
  );
}
