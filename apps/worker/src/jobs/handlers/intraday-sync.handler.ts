import { supportsIntraday, type MarketDataProvider } from '@invertir/market-data';

import type { CandleStore, InstrumentStore } from '../../db/ports';
import {
  isMarketOpen,
  lastMarketClose,
  marketKindOf,
  shouldSyncIntraday,
} from '../../market/market-hours';
import { JobRun } from '../job-run';
import type { HandlerContext, JobHandler, JobSummary } from '../types';

/** Dependencias de {@link IntradaySyncHandler}. */
export interface IntradaySyncDeps extends HandlerContext {
  provider: MarketDataProvider;
  instruments: InstrumentStore;
  candles: CandleStore;
}

/**
 * `intraday-sync`: velas de 1 minuto desde la última guardada, de los seguidos con intradía cuyo
 * mercado está abierto, más una última pasada tras el cierre (ver `shouldSyncIntraday`).
 *
 * - `from` es el `time` de la última vela guardada: se vuelve a pedir esa vela, que pudo guardarse
 *   a medias, y se sobrescribe (upsert).
 * - Los símbolos sin ninguna vela se dejan para `backfill`.
 * - Los ETF irlandeses no tienen intradía y no entran.
 */
export class IntradaySyncHandler implements JobHandler {
  /** Cierre (ms Unix) para el que ya se hizo la pasada final de cada símbolo. */
  private readonly finalPassDone = new Map<string, number>();

  constructor(private readonly deps: IntradaySyncDeps) {}

  async run(): Promise<JobSummary> {
    const { provider, instruments, candles, logger } = this.deps;
    const at = this.deps.now();

    const tracked = (await instruments.listTracked()).filter((instrument) =>
      supportsIntraday(instrument.symbol),
    );
    const lastTimes = await candles.lastTimes(
      '1m',
      tracked.map((instrument) => instrument.id),
    );
    const due = tracked.filter((instrument) =>
      shouldSyncIntraday({
        kind: marketKindOf(instrument.type),
        lastCandle: lastTimes.get(instrument.id) ?? null,
        at,
        finalPassDoneFor: this.finalPassDone.get(instrument.symbol),
      }),
    );
    if (due.length === 0) {
      return { symbols: 0, rows: 0, failures: 0, detail: 'nada que sincronizar' };
    }

    const run = new JobRun('intraday-sync', logger);
    let rows = 0;
    for (const instrument of due) {
      if (this.deps.isStopping()) {
        logger.warn('intraday-sync: interrumpido por el apagado');
        break;
      }
      const from = lastTimes.get(instrument.id) as Date;
      const written = await run.attempt(`velas 1m de ${instrument.symbol}`, async () => {
        const fetched = await provider.getCandles(instrument.symbol, '1m', { from });
        return candles.upsert('1m', instrument.id, fetched);
      });
      if (written === undefined) continue;
      rows += written;
      // Con el mercado cerrado esta fue la pasada final de esa sesión: no se repite.
      const kind = marketKindOf(instrument.type);
      if (!isMarketOpen(kind, at)) {
        const close = lastMarketClose(kind, at);
        if (close) this.finalPassDone.set(instrument.symbol, close.getTime());
      }
    }

    run.finish();
    return { symbols: due.length, rows, failures: run.failures.length };
  }
}
