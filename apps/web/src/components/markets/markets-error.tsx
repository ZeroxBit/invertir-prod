import { Card } from '@/components/ui';
import { AutoRefresh, RetryButton } from './auto-refresh';
import { MarketsLayout } from './markets-overview';

/** Cada cuánto se reintenta sola la carga cuando la API no responde. */
const RETRY_INTERVAL_MS = 15_000;

/**
 * Estado de error de la portada cuando la API no responde: mensaje amable y un botón para
 * reintentar. Además reintenta solo cada 15 s, así que se recupera sin que el usuario haga nada.
 */
export function MarketsError() {
  return (
    <MarketsLayout>
      <header>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Mercados</h1>
      </header>
      <Card
        role="alert"
        className="flex flex-col items-start gap-3 py-8 sm:items-center sm:text-center"
      >
        <h2 className="text-lg font-semibold">No se pudieron cargar los mercados</h2>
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
