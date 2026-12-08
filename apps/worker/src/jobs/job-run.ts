import { classifyError, describeError, toJobError, type ErrorAction } from './errors';
import type { JobLogger } from './types';

/** Fallo de una unidad de trabajo (un símbolo y un paso) que no tumbó el job. */
export interface UnitFailure {
  label: string;
  error: unknown;
  action: ErrorAction;
}

/** Opciones de {@link JobRun.finish}. */
export interface FinishOptions {
  /**
   * Si hay algún fallo reintentable, lanza aunque otras unidades salieran bien. Solo para jobs que
   * al repetirse rehacen únicamente lo pendiente (`backfill`: solo los símbolos sin velas).
   */
  retryPartial?: boolean;
}

/**
 * Seguimiento de las unidades de trabajo de un job (un símbolo, un paso), para que el fallo de una
 * no tumbe todo el job.
 *
 * - `attempt` ejecuta una unidad y registra su fallo. `budget_exhausted` y `auth` paran el job en el
 *   acto con un `UnrecoverableError` (las demás peticiones fallarían igual).
 * - `finish` decide el resultado: si ninguna unidad salió bien, lanza (reintentable o no, según el
 *   error); si hubo éxitos parciales, el job termina bien y los fallos quedan en el log.
 */
export class JobRun {
  private successes = 0;
  readonly failures: UnitFailure[] = [];

  constructor(
    private readonly job: string,
    private readonly logger: JobLogger,
  ) {}

  /** Unidades que salieron bien. */
  get succeeded(): number {
    return this.successes;
  }

  /** Fallos transitorios (los que se arreglarían reintentando), sin contar los propios del símbolo. */
  get transientFailures(): number {
    return this.failures.filter((failure) => failure.action === 'retry').length;
  }

  /**
   * Ejecuta una unidad de trabajo. Devuelve su resultado, o `undefined` si falló de forma
   * recuperable (el fallo queda registrado).
   *
   * @throws {UnrecoverableError} Si el fallo es `budget_exhausted` o `auth`.
   */
  async attempt<T>(label: string, work: () => Promise<T>): Promise<T | undefined> {
    try {
      const result = await work();
      this.successes++;
      return result;
    } catch (error) {
      const action = classifyError(error);
      if (action === 'abort') {
        this.logger.error(
          `${this.job}: ${label} falló y se detiene el job: ${describeError(error)}`,
        );
        throw toJobError(error);
      }
      this.failures.push({ label, error, action });
      this.logger.warn(`${this.job}: ${label} falló: ${describeError(error)}`);
      return undefined;
    }
  }

  /**
   * Cierra el job. Si ninguna unidad salió bien lanza el error que corresponde (con preferencia por
   * uno reintentable, porque puede ser transitorio); con `retryPartial`, también ante un fallo
   * reintentable parcial.
   */
  finish(options: FinishOptions = {}): void {
    if (this.failures.length === 0) return;
    const retryable = this.failures.find((failure) => failure.action === 'retry');
    if (this.successes === 0 || (options.retryPartial === true && retryable !== undefined)) {
      const failure = retryable ?? (this.failures[0] as UnitFailure);
      throw toJobError(failure.error);
    }
  }
}
