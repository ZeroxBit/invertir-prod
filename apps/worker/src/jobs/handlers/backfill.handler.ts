import { supportsIntraday, type MarketDataProvider } from '@invertir/market-data';

import { BACKFILL_CANDLE_LIMIT } from '../../constants';
import type { CandleStore } from '../../db/ports';
import type { CandleInterval } from '../../db/sql';
import { JobRun } from '../job-run';
import type { HandlerContext, JobHandler, JobSummary } from '../types';

/** Dependencias de {@link BackfillHandler}. */
export interface BackfillDeps extends HandlerContext {
  provider: MarketDataProvider;
  candles: CandleStore;
}

/**
 * `backfill`: carga el histórico de los símbolos seguidos que todavía no tienen velas.
 *
 * - Velas `1d` (hasta 5000; de los ETF irlandeses, lo que dé el adaptador).
 * - Velas `1m` (hasta 5000) solo si el símbolo tiene intradía (los ETF irlandeses no).
 *
 * Es reanudable: solo toca lo que falta, así que un reintento del job no repite lo ya cargado ni
 * gasta créditos de más. Por eso un fallo reintentable parcial también reintenta el job.
 */
export class BackfillHandler implements JobHandler {
  constructor(private readonly deps: BackfillDeps) {}

  async run(): Promise<JobSummary> {
    const { provider, candles, logger } = this.deps;
    const pending = (await candles.backfillState()).filter(
      (state) => !state.has1d || (!state.has1m && supportsIntraday(state.symbol)),
    );
    if (pending.length === 0) {
      return { symbols: 0, rows: 0, failures: 0, detail: 'todos los seguidos tienen velas' };
    }

    const run = new JobRun('backfill', logger);
    let rows = 0;
    const load = async (id: number, symbol: string, interval: CandleInterval) => {
      const loaded = await run.attempt(`velas ${interval} de ${symbol}`, async () => {
        const fetched = await provider.getCandles(symbol, interval, {
          limit: BACKFILL_CANDLE_LIMIT,
        });
        return candles.upsert(interval, id, fetched);
      });
      rows += loaded ?? 0;
    };

    for (const state of pending) {
      if (this.deps.isStopping()) {
        logger.warn(
          'backfill: interrumpido por el apagado; el resto queda para el próximo arranque',
        );
        break;
      }
      if (!state.has1d) await load(state.id, state.symbol, '1d');
      if (!state.has1m && supportsIntraday(state.symbol)) await load(state.id, state.symbol, '1m');
    }

    run.finish({ retryPartial: true });
    return { symbols: pending.length, rows, failures: run.failures.length };
  }
}
