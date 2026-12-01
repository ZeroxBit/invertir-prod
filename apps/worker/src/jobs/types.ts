import type { JobData, JobName } from '../constants';

/** Logger mínimo que usan los handlers (el `Logger` de Nest lo cumple; en los tests, uno falso). */
export interface JobLogger {
  debug(message: string): void;
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/** Dependencias comunes de todos los handlers. */
export interface HandlerContext {
  logger: JobLogger;
  /** Reloj; en los tests, uno fijo. */
  now: () => Date;
  /** Devuelve `true` cuando se está apagando el worker: los handlers paran entre símbolos. */
  isStopping: () => boolean;
}

/** Resultado de un job, para el resumen del log. */
export interface JobSummary {
  /** Símbolos o instrumentos que se procesaron. */
  symbols: number;
  /** Filas escritas en la BD (velas, cotizaciones o instrumentos). */
  rows: number;
  /** Unidades de trabajo que fallaron sin tumbar el job. */
  failures: number;
  /** Nota libre para el log (por ejemplo, «mercados cerrados»). */
  detail?: string;
}

/** Encola un job (por ejemplo, `backfill` tras `catalog-sync`). */
export type EnqueueJob = (name: JobName, data?: JobData) => Promise<void>;

/** Un handler de job. */
export interface JobHandler {
  run(data: JobData): Promise<JobSummary>;
}
