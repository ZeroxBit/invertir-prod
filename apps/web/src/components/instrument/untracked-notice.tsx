import { Card } from '@/components/ui';

/**
 * Aviso de un instrumento que el worker no sigue: sin cotizaciones ni velas. En esta aplicación
 * local, "seguirlo" es añadirlo a `TRACKED_SYMBOLS` y reiniciar el worker.
 */
export function UntrackedNotice() {
  return (
    <Card role="note" className="border-warning/40 bg-warning/10 text-sm">
      <p className="font-medium text-foreground">
        Este instrumento no está en seguimiento: no hay cotizaciones ni velas.
      </p>
      <p className="mt-1 text-muted-foreground">
        Para seguirlo, añádelo a{' '}
        <code className="rounded bg-surface-muted px-1 py-0.5 text-xs text-foreground">
          TRACKED_SYMBOLS
        </code>{' '}
        en el{' '}
        <code className="rounded bg-surface-muted px-1 py-0.5 text-xs text-foreground">.env</code> y
        reinicia el worker.
      </p>
    </Card>
  );
}
