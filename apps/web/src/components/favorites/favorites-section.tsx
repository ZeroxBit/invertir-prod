'use client';

import { useEffect, useRef, useState } from 'react';
import { FROM_TABLET } from '@/components/markets/columns';
import { QuoteRow } from '@/components/markets/quote-row';
import { Card, Section, TBody, THead, Table, Th, Tr } from '@/components/ui';
import { favoriteSectionId, quoteIntervalText, useFavorites } from '@/lib/favorites';
import { StarIcon } from './star-icon';

export interface FavoritesSectionProps {
  /**
   * El servidor no pudo pedir los favoritos (la API no respondió): mientras el cliente aún no
   * tiene la lista, la sección muestra un error pequeño en vez de "Cargando…".
   */
  loadFailed?: boolean;
}

/** Botón que el foco debe recuperar tras mover una fila (la fila se recoloca en el DOM). */
interface PendingFocus {
  symbol: string;
  delta: -1 | 1;
}

/**
 * Sección "Mis favoritos" de la portada: una tabla con las filas de siempre (cotización en vivo,
 * estrella para quitar, sparkline y volumen) y botones "Subir" y "Bajar" por fila para reordenar,
 * que anuncian la nueva posición. Debajo del título dice cada cuánto se actualizan los precios.
 *
 * Refleja al instante lo que se marca en cualquier otra parte de la página, porque lee del mismo
 * almacén que las estrellas. Un favorito recién añadido sin cotización muestra "Cargando datos…"
 * (o "Sin datos: worker apagado" si la API dice que el worker no está en marcha),
 * que se resuelve solo con el tiempo real y el auto-refresco.
 */
export function FavoritesSection({ loadFailed = false }: FavoritesSectionProps) {
  const favorites = useFavorites();
  const [announcement, setAnnouncement] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<PendingFocus | null>(null);

  // Tras mover una fila el navegador puede quitarle el foco al botón: se le devuelve (al otro
  // sentido si el botón quedó deshabilitado por estar la fila en un extremo).
  const { items } = favorites;
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target || !rootRef.current) return;
    pendingFocus.current = null;
    const same = target.delta < 0 ? 'up' : 'down';
    const other = target.delta < 0 ? 'down' : 'up';
    const find = (direction: string) =>
      rootRef.current?.querySelector<HTMLButtonElement>(
        `button[data-move="${target.symbol}:${direction}"]:not(:disabled)`,
      );
    (find(same) ?? find(other))?.focus();
  }, [items]);

  if (!favorites.available) return null;

  function handleMove(symbol: string, delta: -1 | 1) {
    const position = favorites.move(symbol, delta);
    if (position === null) return;
    pendingFocus.current = { symbol, delta };
    setAnnouncement(`${symbol} movido a la posición ${position} de ${favorites.count}`);
  }

  const { status } = favorites;
  const failed = status === 'error' || (status === 'loading' && loadFailed);
  const intervalText =
    status === 'ready' ? quoteIntervalText(favorites.quoteIntervalSeconds) : null;

  return (
    <div ref={rootRef}>
      <Section
        id="mercado-favoritos"
        title="Mis favoritos"
        description={intervalText ?? undefined}
        action={
          status === 'ready' ? (
            <span className="tabular text-xs text-muted-foreground">
              {favorites.count} de {favorites.max}
            </span>
          ) : undefined
        }
      >
        {failed ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-surface px-4 py-3 text-sm"
          >
            <p className="text-muted-foreground">No se pudieron cargar tus favoritos.</p>
            <button
              type="button"
              onClick={() => void favorites.refetch()}
              className="cursor-pointer rounded-md px-2 py-1 font-medium text-accent hover:bg-accent/10"
            >
              Reintentar
            </button>
          </div>
        ) : status === 'loading' ? (
          <p role="status" className="text-sm text-muted-foreground">
            Cargando favoritos…
          </p>
        ) : items.length === 0 ? (
          <Card className="py-8 text-center text-sm text-muted-foreground">
            <p>
              Aún no tienes favoritos. Pulsa la estrella{' '}
              <StarIcon width={16} height={16} className="inline align-text-bottom text-accent" />{' '}
              en cualquier acción o ETF para añadirlo.
            </p>
          </Card>
        ) : (
          <>
            <Card padding="none">
              <Table caption="Mis favoritos" dense>
                <THead>
                  <Tr>
                    <Th className="w-10">
                      <span className="sr-only">Favorito</span>
                    </Th>
                    <Th>Símbolo</Th>
                    <Th numeric>Precio</Th>
                    <Th numeric>Cambio</Th>
                    <Th numeric>Cambio %</Th>
                    <Th numeric className={FROM_TABLET}>
                      30 sesiones
                    </Th>
                    <Th numeric className={FROM_TABLET}>
                      Volumen
                    </Th>
                    <Th numeric className="w-20">
                      <span className="sr-only">Orden</span>
                    </Th>
                  </Tr>
                </THead>
                <TBody>
                  {items.map((item, index) => (
                    <QuoteRow
                      key={item.instrument.symbol}
                      item={item}
                      sectionId={favoriteSectionId(item)}
                      favoriteColumn
                      favoriteList={{ position: index, count: items.length, onMove: handleMove }}
                    />
                  ))}
                </TBody>
              </Table>
            </Card>
            <p className="text-xs text-muted-foreground">
              Precios en USD, salvo los ETF irlandeses, que llevan su divisa.
            </p>
          </>
        )}
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </Section>
    </div>
  );
}
