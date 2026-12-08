import type { FavoritesResponse, MarketOverview } from '@invertir/shared';
import type { ReactNode } from 'react';
import { FavoritesSection } from '@/components/favorites/favorites-section';
import { Card } from '@/components/ui';
import { FavoritesSeed } from '@/lib/favorites';
import { LocalTime } from '@/lib/local-time';
import { AutoRefresh } from './auto-refresh';
import { IndexStrip } from './index-strip';
import { LiveStatus } from './live-status';
import { Movers } from './movers';
import { SectionTable } from './section-table';

/** Contenedor común de la portada (lo comparten la vista de datos y la de error). */
export function MarketsLayout({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-7xl space-y-8 px-4 py-6 sm:px-6">{children}</div>;
}

export interface MarketsOverviewProps {
  overview: MarketOverview;
  /** Favoritos pedidos en el servidor, o `null` si no se pudieron pedir. */
  favorites?: FavoritesResponse | null;
  /** Bloque de noticias (llega en streaming desde la página): va justo después de los movers. */
  news?: ReactNode;
}

/**
 * Portada de mercados: "Mis favoritos", índices, movers, noticias y una tabla por sección, con
 * cotizaciones en vivo. Los favoritos van primero y salen del mismo almacén que las estrellas de
 * las tablas, así que marcar uno abajo lo añade arriba al instante.
 */
export function MarketsOverview({ overview, favorites = null, news = null }: MarketsOverviewProps) {
  // La API omite las secciones vacías; aquí también, por si llegara alguna.
  const sections = overview.sections.filter((section) => section.items.length > 0);
  const indices = sections.find((section) => section.id === 'indices');
  const tables = sections.filter((section) => section.id !== 'indices');

  return (
    <MarketsLayout>
      {/* Antes que cualquier estrella: así salen marcadas ya en el HTML del servidor. */}
      <FavoritesSeed response={favorites} />
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Mercados</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Acciones y ETF de EE.UU., divisas y criptomonedas.
          </p>
        </div>
        <div className="flex flex-col gap-1 text-xs text-muted-foreground sm:items-end">
          <LiveStatus />
          <p>
            Lista generada: <LocalTime iso={overview.generatedAt} />
          </p>
        </div>
      </header>

      <FavoritesSection loadFailed={favorites === null} />

      {sections.length === 0 ? (
        <Card className="py-10 text-center">
          <p className="font-medium">Todavía no hay cotizaciones para mostrar</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Cuando haya instrumentos con datos aparecerán aquí.
          </p>
        </Card>
      ) : (
        <>
          {indices && <IndexStrip section={indices} />}
          <Movers movers={overview.movers} />
          {news}
          {tables.map((section) => (
            <SectionTable key={section.id} section={section} />
          ))}
        </>
      )}

      <p className="text-xs leading-relaxed text-muted-foreground">
        Datos de Twelve Data (EE.UU., divisas y cripto) y Alpha Vantage (ETF irlandeses, cierre del
        día anterior). Noticias: Finnhub y el medio de cada titular.
      </p>

      <AutoRefresh />
    </MarketsLayout>
  );
}
