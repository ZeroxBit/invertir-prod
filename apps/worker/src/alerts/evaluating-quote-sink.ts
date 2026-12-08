import type { Quote } from '@invertir/shared';

import { describeError } from '../jobs/errors';
import type { QuoteSink } from '../jobs/quote-sink';
import type { JobLogger } from '../jobs/types';
import type { AlertEvaluator } from './alert-evaluator';

/**
 * {@link QuoteSink} que, tras escribir las cotizaciones en Redis y en la BD, evalúa las alertas con
 * ellas. Es el único punto de evaluación: lo usan `quotes-poll` y la cotización diaria de los ETF
 * irlandeses (`daily-sync`). Si la escritura falla, no se evalúa nada. Un fallo del evaluador nunca
 * hace fallar el job.
 */
export class EvaluatingQuoteSink implements QuoteSink {
  constructor(
    private readonly inner: QuoteSink,
    private readonly evaluator: Pick<AlertEvaluator, 'evaluate'>,
    private readonly logger: JobLogger,
  ) {}

  async write(quotes: readonly Quote[], idBySymbol: ReadonlyMap<string, number>): Promise<number> {
    const written = await this.inner.write(quotes, idBySymbol);
    try {
      await this.evaluator.evaluate(quotes, idBySymbol);
    } catch (error) {
      // `evaluate` no lanza, pero el job de cotizaciones no debe depender de ello.
      this.logger.warn(`No se pudieron evaluar las alertas: ${describeError(error)}`);
    }
    return written;
  }
}
