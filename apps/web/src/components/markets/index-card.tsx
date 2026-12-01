'use client';

import type { OverviewItem } from '@invertir/shared';
import Link from 'next/link';
import { Badge, Card, FlashOnChange, PriceChange, Sparkline } from '@/components/ui';
import { formatPrice } from '@/lib/format';
import { instrumentHref } from '@/lib/links';
import { priceOptions } from '@/lib/markets/sections';
import { useLiveQuote } from '@/lib/realtime';

/**
 * Tarjeta de un índice de la portada. Como el plan de datos no incluye índices, se muestra el ETF
 * que lo replica (SPY para el S&P 500): el precio es el del ETF y la insignia "vía ETF" lo dice.
 * Toda la tarjeta es un enlace a la ficha del ETF (el enlace del título se extiende con `after`).
 */
export function IndexCard({ item }: { item: OverviewItem }) {
  const { instrument } = item;
  const quote = useLiveQuote(instrument.symbol, item.quote);
  const options = priceOptions(instrument);

  return (
    <Card
      as="li"
      padding="sm"
      className="@container relative flex min-w-0 flex-col gap-1.5 transition-colors focus-within:border-accent hover:border-accent"
    >
      <div className="min-w-0">
        <h3 className="truncate text-sm font-semibold">
          <Link
            href={instrumentHref(instrument.symbol)}
            className="rounded-sm after:absolute after:inset-0"
          >
            {item.label}
          </Link>
        </h3>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span>{instrument.symbol}</span>
          <Badge variant="info" className="px-1.5 py-0 text-[0.7rem]">
            vía ETF
          </Badge>
        </p>
      </div>
      <p className="tabular truncate text-lg font-semibold tracking-tight @[11rem]:text-xl">
        <FlashOnChange value={quote?.price}>
          {formatPrice(quote?.price, undefined, options)}
        </FlashOnChange>
      </p>
      {/*
        Cambio y sparkline. En tarjetas estrechas (2 columnas en el móvil, menos de 13 rem de ancho
        útil) la sparkline ocupa todo el ancho y baja a su propia fila, bajo el cambio. En las
        anchas va a la derecha del cambio, y si aun así no cupieran juntos `flex-wrap` la baja a
        otra fila: la sparkline nunca se pinta encima del texto.
      */}
      <div className="flex flex-wrap items-end justify-between gap-x-2 gap-y-1">
        <FlashOnChange
          value={quote?.changePercent}
          className="min-w-0 text-xs tracking-tight @[11rem]:text-sm @[11rem]:tracking-normal"
        >
          <PriceChange
            change={quote?.change}
            changePercent={quote?.changePercent}
            price={quote?.price}
            {...options}
          />
        </FlashOnChange>
        <Sparkline
          values={item.sparkline}
          className="h-6 w-full @[13rem]:ml-auto @[13rem]:h-7 @[13rem]:w-16 @[13rem]:shrink-0"
        />
      </div>
    </Card>
  );
}
