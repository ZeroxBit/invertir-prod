'use client';

import { useWorkerStatus } from '@/lib/worker-status';

/** Línea del pie de página con el worker apagado. */
export const WORKER_DOWN_FOOTER_TEXT = 'Worker apagado: los precios no se actualizan.';

/**
 * Aviso discreto del pie de página cuando la API dice que el worker (el que descarga los precios) no
 * está en marcha. Con `up`, `unknown` o sin el dato no pinta nada. Lee el sondeo compartido de
 * `/health` (`lib/worker-status`), así que aparece y desaparece solo; en el servidor y al hidratar
 * no se ve (el estado es `unknown`), de modo que no hay diferencias de hidratación.
 */
export function WorkerDownNote() {
  const worker = useWorkerStatus();
  if (worker !== 'down') return null;
  return (
    <p className="text-xs text-warning md:text-right" data-testid="worker-down-note">
      {WORKER_DOWN_FOOTER_TEXT}
    </p>
  );
}
