import { AutoRefresh, RetryButton } from '@/components/markets/auto-refresh';
import { Card } from '@/components/ui';

/** Cada cuánto se reintenta sola la carga cuando la API no responde. */
const RETRY_INTERVAL_MS = 15_000;

/**
 * Estado de error de las pestañas de fundamentales cuando la API no responde (no es lo mismo que
 * un `error` de la carga de los informes, que explica la propia API): mensaje amable y un botón
 * para reintentar, con el mismo patrón que la portada.
 */
export function FundamentalsError() {
  return (
    <>
      <Card
        role="alert"
        className="flex flex-col items-start gap-3 py-8 sm:items-center sm:text-center"
      >
        <p className="font-medium">No se pudieron cargar los datos fundamentales</p>
        <p className="max-w-xl text-sm text-muted-foreground">
          No pudimos obtener los datos en este momento. Es un problema temporal: volveremos a
          intentarlo en unos segundos, o puedes hacerlo tú ahora.
        </p>
        <RetryButton />
      </Card>
      <AutoRefresh intervalMs={RETRY_INTERVAL_MS} />
    </>
  );
}
