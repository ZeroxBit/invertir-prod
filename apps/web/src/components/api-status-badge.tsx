import type { ApiHealthState } from '@/lib/api-health';

export type ApiStatusBadgeState = ApiHealthState | 'checking';

const DOT_STYLES: Record<ApiStatusBadgeState, string> = {
  online: 'bg-positive',
  degraded: 'bg-warning',
  offline: 'bg-negative',
  checking: 'bg-muted-foreground animate-pulse',
};

/** Punto de color + texto con el estado de la API. */
export function ApiStatusBadge({ state, label }: { state: ApiStatusBadgeState; label: string }) {
  return (
    <p className="flex items-center gap-2 text-xs text-muted-foreground" data-state={state}>
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${DOT_STYLES[state]}`} />
      <span>{label}</span>
    </p>
  );
}
