import { Suspense } from 'react';
import { ApiStatus } from './api-status';
import { ApiStatusBadge } from './api-status-badge';
import { WorkerDownNote } from './worker-down-note';

export function SiteFooter() {
  return (
    <footer className="border-t bg-surface">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 px-4 py-6 sm:px-6 md:flex-row md:items-center md:justify-between">
        <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
          La información de este sitio es solo informativa y no constituye asesoría de inversión.
          Los datos pueden tener retraso.
        </p>
        <div className="flex flex-col gap-1 md:shrink-0 md:items-end">
          <Suspense fallback={<ApiStatusBadge state="checking" label="Comprobando API…" />}>
            <ApiStatus />
          </Suspense>
          <WorkerDownNote />
        </div>
      </div>
    </footer>
  );
}
