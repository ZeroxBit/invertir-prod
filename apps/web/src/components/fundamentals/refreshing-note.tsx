import type { FundamentalsOverview } from '@invertir/shared';
import { AutoRefresh } from '@/components/markets/auto-refresh';

/** Cada cuánto se vuelve a pedir la página mientras se actualizan los informes. */
export const REFRESH_POLL_MS = 3000;

/**
 * Nota discreta de que los informes se están actualizando (`loading`) cuando ya hay datos que
 * mostrar: los datos se ven y la página se refresca sola hasta que termina.
 */
export function RefreshingNote({ status }: { status: FundamentalsOverview['status'] }) {
  if (status !== 'loading') return null;
  return (
    <>
      <p role="status" className="text-xs text-muted-foreground">
        Actualizando los informes de la SEC…
      </p>
      <AutoRefresh intervalMs={REFRESH_POLL_MS} />
    </>
  );
}
