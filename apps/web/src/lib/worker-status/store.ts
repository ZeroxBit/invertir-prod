import type { WorkerHealth } from '@invertir/shared';
import { fetchApiHealth, workerStatusOf, type ApiHealthResult } from '@/lib/api-health';

/** Estado del worker que muestra la web: `unknown` es "no se sabe" (y se escribe como siempre). */
export type WorkerStatus = WorkerHealth['status'];

/** Cada cuánto se vuelve a preguntar a `/health` mientras alguien espera al worker. */
export const WORKER_POLL_MS = 10_000;

export interface WorkerStatusStoreOptions {
  /** Consulta de `/health`; por defecto la de `@/lib/api-health` (la misma del pie de página). */
  fetchHealth?: () => Promise<ApiHealthResult>;
  pollMs?: number;
}

/**
 * Estado del worker según `GET /health` de la API, para los textos que esperan a que descargue
 * datos ("Cargando datos…"). No depende de React.
 *
 * Solo consulta mientras haya alguien suscrito (una fila sin cotización, el aviso de la ficha): al
 * primer suscriptor pregunta enseguida y luego cada `pollMs`, y al irse el último deja de hacerlo.
 * No pregunta con la pestaña oculta y al volver a verse pregunta de inmediato. Una sola consulta
 * sirve a todos los suscriptores. Antes de la primera respuesta, y si la API no contesta o no trae
 * el campo `worker`, el estado es `unknown`: nunca se afirma que esté apagado sin saberlo.
 */
export class WorkerStatusStore {
  private readonly fetchHealth: () => Promise<ApiHealthResult>;
  private readonly pollMs: number;

  private status: WorkerStatus = 'unknown';
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;

  constructor(options: WorkerStatusStoreOptions = {}) {
    this.fetchHealth = options.fetchHealth ?? fetchApiHealth;
    this.pollMs = options.pollMs ?? WORKER_POLL_MS;
  }

  getSnapshot = (): WorkerStatus => this.status;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.start();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stop();
    };
  };

  /** Consulta `/health` ahora y actualiza el estado. Una sola consulta a la vez. */
  async refresh(): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      this.set(workerStatusOf(await this.fetchHealth()));
    } catch {
      // `fetchApiHealth` no lanza; por si lo hiciera otra consulta, no se sabe.
      this.set('unknown');
    } finally {
      this.inFlight = false;
    }
  }

  private readonly onVisible = (): void => {
    if (document.visibilityState === 'visible') void this.refresh();
  };

  private start(): void {
    if (this.timer !== null) return;
    this.onVisible();
    this.timer = setInterval(this.onVisible, this.pollMs);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  private stop(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
    document.removeEventListener('visibilitychange', this.onVisible);
  }

  private set(status: WorkerStatus): void {
    if (status === this.status) return;
    this.status = status;
    for (const listener of [...this.listeners]) listener();
  }
}
