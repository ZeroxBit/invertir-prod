import { isIrishListed, supportsIntraday, type MarketDataProvider } from '@invertir/market-data';

import { DAILY_SYNC_CANDLE_LIMIT, type DailySyncScope, type JobData } from '../../constants';
import type { CandleStore, InstrumentStore, TrackedInstrument } from '../../db/ports';
import { JobRun } from '../job-run';
import type { QuoteSink } from '../quote-sink';
import type { HandlerContext, JobHandler, JobSummary } from '../types';

/** Dependencias de {@link DailySyncHandler}. */
export interface DailySyncDeps extends HandlerContext {
  provider: MarketDataProvider;
  instruments: InstrumentStore;
  candles: CandleStore;
  sink: QuoteSink;
}

/**
 * `daily-sync`: velas diarias recientes (10) de los seguidos.
 *
 * - `markets` (22:15 UTC): acciones, ETF, divisas y cripto. La vela del día ya está cerrada o, en
 *   divisas y cripto, casi; el upsert la corrige al día siguiente.
 * - `irish` (07:00 UTC): los ETF irlandeses, que van por Alpha Vantage. Pide primero la cotización
 *   (que se escribe en Redis, pub/sub y `quotes_latest`, como en `quotes-poll`) y luego las velas
 *   diarias: salen de la misma petición, porque el adaptador guarda la serie en memoria. Así cada
 *   ETF gasta UNA petición de las 25 diarias.
 */
export class DailySyncHandler implements JobHandler {
  constructor(private readonly deps: DailySyncDeps) {}

  async run(data: JobData): Promise<JobSummary> {
    const scope: DailySyncScope = data.scope ?? 'markets';
    const tracked = await this.deps.instruments.listTracked();
    return scope === 'irish'
      ? this.runIrish(tracked.filter((instrument) => isIrishListed(instrument.symbol)))
      : this.runMarkets(tracked.filter((instrument) => supportsIntraday(instrument.symbol)));
  }

  private async runMarkets(instruments: TrackedInstrument[]): Promise<JobSummary> {
    if (instruments.length === 0) {
      return { symbols: 0, rows: 0, failures: 0, detail: 'sin símbolos seguidos' };
    }
    const run = new JobRun('daily-sync', this.deps.logger);
    const rows = await this.syncDailyCandles(run, instruments);
    run.finish();
    return { symbols: instruments.length, rows, failures: run.failures.length };
  }

  private async runIrish(instruments: TrackedInstrument[]): Promise<JobSummary> {
    const { provider, sink, logger } = this.deps;
    if (instruments.length === 0) {
      return { symbols: 0, rows: 0, failures: 0, detail: 'sin ETF irlandeses seguidos' };
    }
    const run = new JobRun('daily-sync (ETF irlandeses)', logger);

    const idBySymbol = new Map(instruments.map((instrument) => [instrument.symbol, instrument.id]));
    const quotes = await run.attempt('cotizaciones', async () => {
      const received = await provider.getQuotes([...idBySymbol.keys()]);
      const wanted = received.filter((quote) => idBySymbol.has(quote.symbol));
      await sink.write(wanted, idBySymbol);
      return wanted;
    });

    const rows = await this.syncDailyCandles(run, instruments);
    run.finish();
    return {
      symbols: instruments.length,
      rows: rows + (quotes?.length ?? 0),
      failures: run.failures.length,
    };
  }

  /** Velas `1d` recientes de cada instrumento; devuelve las filas escritas. */
  private async syncDailyCandles(run: JobRun, instruments: TrackedInstrument[]): Promise<number> {
    const { provider, candles, logger } = this.deps;
    let rows = 0;
    for (const instrument of instruments) {
      if (this.deps.isStopping()) {
        logger.warn('daily-sync: interrumpido por el apagado');
        break;
      }
      const written = await run.attempt(`velas 1d de ${instrument.symbol}`, async () => {
        const fetched = await provider.getCandles(instrument.symbol, '1d', {
          limit: DAILY_SYNC_CANDLE_LIMIT,
        });
        return candles.upsert('1d', instrument.id, fetched);
      });
      rows += written ?? 0;
    }
    return rows;
  }
}
