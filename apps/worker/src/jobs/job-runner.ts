import { UnrecoverableError } from 'bullmq';

import { JOB_NAMES, type JobData, type JobName } from '../constants';
import { describeError, toJobError } from './errors';
import type { JobHandler, JobLogger, JobSummary } from './types';

/** Datos del intento en curso, para el log. */
export interface AttemptInfo {
  /** Número de intento, empezando en 1. */
  attempt: number;
  /** Intentos máximos del job. */
  attempts: number;
}

/**
 * Despacha cada job a su handler, registra el resumen (símbolos, filas escritas y duración) y
 * traduce los errores para BullMQ: reintentables se relanzan tal cual y el resto como
 * `UnrecoverableError`.
 */
export class JobRunner {
  constructor(
    private readonly handlers: Readonly<Record<JobName, JobHandler>>,
    private readonly logger: JobLogger,
  ) {}

  async run(
    name: string,
    data: JobData = {},
    info: AttemptInfo = { attempt: 1, attempts: 1 },
  ): Promise<JobSummary> {
    const handler = this.handlerFor(name);
    if (!handler) {
      const known = Object.values(JOB_NAMES).join(', ');
      throw new UnrecoverableError(`Job desconocido: "${name}" (los válidos son: ${known})`);
    }
    const label = data.scope
      ? `${name} (${data.scope})`
      : data.staleOnly
        ? `${name} (arranque)`
        : name;

    const started = performance.now();
    try {
      const summary = await handler.run(data);
      const seconds = ((performance.now() - started) / 1000).toFixed(2);
      const parts = [
        `${summary.symbols} símbolo(s)`,
        `${summary.rows} fila(s) escritas`,
        ...(summary.failures > 0 ? [`${summary.failures} fallo(s)`] : []),
        `${seconds} s`,
        ...(summary.detail ? [summary.detail] : []),
      ];
      const message = `${label} completado: ${parts.join(', ')}`;
      // Un sondeo sin nada que hacer (mercados cerrados) no merece una línea de log visible.
      if (summary.symbols === 0) this.logger.debug(message);
      else this.logger.log(message);
      return summary;
    } catch (error) {
      const mapped = toJobError(error);
      const willRetry = !(mapped instanceof UnrecoverableError) && info.attempt < info.attempts;
      const seconds = ((performance.now() - started) / 1000).toFixed(2);
      this.logger.error(
        `${label} falló en ${seconds} s (intento ${info.attempt} de ${info.attempts}, ` +
          `${willRetry ? 'se reintentará' : 'no se reintentará'}): ${describeError(error)}`,
      );
      throw mapped;
    }
  }

  private handlerFor(name: string): JobHandler | undefined {
    return (Object.values(JOB_NAMES) as string[]).includes(name)
      ? this.handlers[name as JobName]
      : undefined;
  }
}
