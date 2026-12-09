'use client';

import type { OverviewItem, OverviewSectionId } from '@invertir/shared';
import Link from 'next/link';
import { FavoriteButton } from '@/components/favorites/favorite-button';
import { MoveButtons } from '@/components/favorites/move-buttons';
import { Badge, FlashOnChange, PriceChange, Sparkline, Td, Tr } from '@/components/ui';
import { formatPrice, formatVolume } from '@/lib/format';
import { instrumentHref } from '@/lib/links';
import { priceCurrency, priceOptions, showsVolume } from '@/lib/markets/sections';
import { useLiveQuote } from '@/lib/realtime';
import { WORKER_DOWN_ROW_TEXT, WORKER_DOWN_ROW_TITLE, useWorkerStatus } from '@/lib/worker-status';
import { FROM_TABLET, SYMBOL_LINK } from './columns';

/** Cómo se comporta la fila dentro de la lista "Mis favoritos". */
export interface FavoriteListRow {
  /** Posición de la fila (desde 0) y número de filas: los extremos no se pueden mover más. */
  position: number;
  count: number;
  /** Se llama al pulsar "Subir" (`-1`) o "Bajar" (`1`). */
  onMove: (symbol: string, delta: -1 | 1) => void;
}

export interface QuoteRowProps {
  item: OverviewItem;
  /** Sección a la que pertenece: decide si lleva volumen y cómo se escribe la divisa. */
  sectionId: OverviewSectionId;
  /**
   * Añade la celda de la estrella de favoritos (a la izquierda). La tabla decide si lleva esa
   * columna; la estrella solo se pinta en acciones y ETF.
   */
  favoriteColumn?: boolean;
  /**
   * Fila de "Mis favoritos": añade los botones "Subir" y "Bajar" y, mientras no hay cotización,
   * escribe "Cargando datos…" en lugar de guiones (o "Sin datos: worker apagado" si la API dice
   * que el worker, que descarga los precios, no está en marcha).
   */
  favoriteList?: FavoriteListRow;
}

/**
 * Lo que dice una fila de favoritos mientras no tiene cotización. Es un componente aparte porque
 * leer el estado del worker activa la consulta a `/health`, y solo debe hacerse mientras la fila
 * espera datos. Con el worker apagado cambia (en cuanto una consulta lo detecta) y vuelve solo a
 * "Cargando datos…" cuando se arranca.
 */
function PendingQuote() {
  const worker = useWorkerStatus();
  if (worker === 'down') {
    return (
      <span title={WORKER_DOWN_ROW_TITLE} className="text-warning">
        {WORKER_DOWN_ROW_TEXT}
      </span>
    );
  }
  return 'Cargando datos…';
}

/**
 * Fila de una tabla de la portada, con la cotización en vivo. Es un componente de cliente por fila:
 * cuando llega una cotización solo se vuelve a renderizar la fila de ese símbolo.
 */
export function QuoteRow({ item, sectionId, favoriteColumn = false, favoriteList }: QuoteRowProps) {
  const { instrument } = item;
  const quote = useLiveQuote(instrument.symbol, item.quote);
  const options = priceOptions(instrument);

  const loading = favoriteList !== undefined && quote === null;

  return (
    <Tr hoverable>
      {favoriteColumn && (
        <td className="w-10 py-1 pr-0 pl-2">
          <FavoriteButton symbol={instrument.symbol} type={instrument.type} item={item} />
        </td>
      )}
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
      {loading ? (
        <Td colSpan={3} className="text-sm text-muted-foreground italic">
          <PendingQuote />
        </Td>
      ) : (
        <>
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
        </>
      )}
      <Td className={FROM_TABLET}>
        <div className="flex justify-end">
          <Sparkline values={item.sparkline} className="h-6 w-20" />
        </div>
      </Td>
      {showsVolume(sectionId) && (
        <Td numeric className={FROM_TABLET}>
          {loading ? null : formatVolume(quote?.volume)}
        </Td>
      )}
      {favoriteList && (
        <td className="w-20 px-2 py-1 text-right whitespace-nowrap">
          <MoveButtons
            symbol={instrument.symbol}
            position={favoriteList.position}
            count={favoriteList.count}
            onMove={favoriteList.onMove}
          />
        </td>
      )}
    </Tr>
  );
}
