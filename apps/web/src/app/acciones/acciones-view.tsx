import type { FavoritesResponse, MarketOverview, OverviewSectionId } from '@invertir/shared';
import { AutoRefresh, RetryButton } from '@/components/markets/auto-refresh';
import { LiveStatus } from '@/components/markets/live-status';
import { MarketsLayout } from '@/components/markets/markets-overview';
import { SectionTable } from '@/components/markets/section-table';
import { Card } from '@/components/ui';
import { FavoritesSeed } from '@/lib/favorites';

/** Secciones de la portada que forman la lista: índices (vía ETF), acciones y ETF. */
export const LIST_SECTION_IDS: readonly OverviewSectionId[] = [
  'indices',
  'stocks',
  'etfs',
  'irish-etfs',
];

/** Cada cuánto se reintenta sola la carga cuando la API no responde. */
const RETRY_INTERVAL_MS = 15_000;

const TITLE = 'Acciones y ETF';

function Header({ children }: { children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{TITLE}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Solo se muestran los instrumentos en seguimiento. Usa el buscador para ver cualquier otro.
        </p>
      </div>
      {children}
    </header>
  );
}

/**
 * Lista de acciones y ETF en seguimiento: una tabla por sección, con cotizaciones en vivo y la
 * estrella de favoritos en cada fila. `favorites` son los favoritos pedidos en el servidor.
 */
export function AccionesView({
  overview,
  favorites = null,
}: {
  overview: MarketOverview;
  favorites?: FavoritesResponse | null;
}) {
  const sections = overview.sections.filter(
    (section) => LIST_SECTION_IDS.includes(section.id) && section.items.length > 0,
  );

  return (
    <MarketsLayout>
      <FavoritesSeed response={favorites} />
      <Header>
        <div className="text-xs text-muted-foreground sm:text-right">
          <LiveStatus />
        </div>
      </Header>

      {sections.length === 0 ? (
        <Card className="py-10 text-center">
          <p className="font-medium">Todavía no hay acciones ni ETF en seguimiento</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Cuando el worker siga instrumentos aparecerán aquí.
          </p>
        </Card>
      ) : (
        <div className="space-y-8">
          {sections.map((section) => (
            <SectionTable key={section.id} section={section} />
          ))}
        </div>
      )}

      <AutoRefresh />
    </MarketsLayout>
  );
}

/** Estado de error de la lista cuando la API no responde: reintenta sola y con un botón. */
export function AccionesError() {
  return (
    <MarketsLayout>
      <Header />
      <Card
        role="alert"
        className="flex flex-col items-start gap-3 py-8 sm:items-center sm:text-center"
      >
        <h2 className="text-lg font-semibold">No se pudo cargar la lista</h2>
        <p className="max-w-xl text-sm text-muted-foreground">
          No pudimos obtener los datos en este momento. Es un problema temporal: volveremos a
          intentarlo en unos segundos, o puedes hacerlo tú ahora.
        </p>
        <RetryButton />
      </Card>
      <AutoRefresh intervalMs={RETRY_INTERVAL_MS} />
    </MarketsLayout>
  );
}
