import { parseSubmissions } from '@invertir/fundamentals';
import { FUNDAMENTALS_STALE_DAYS } from '@invertir/shared';

import { describeError } from '../jobs/errors';
import type { JobLogger } from '../jobs/types';
import type { FundamentalsQueuePort } from './queue-port';
import type { FinnhubSource, SecSource } from './sources';
import type { FundamentalsStore, StockToCheck } from './store';

/** Resultado de la comprobación diaria. */
export interface DailyCheckSummary {
  /** Acciones revisadas. */
  checked: number;
  /** Acciones con un informe nuevo: se recargan por completo. */
  reloads: number;
  /** Acciones sin informe nuevo: solo se refresca la parte de Finnhub. */
  refreshes: number;
  /** Acciones cuya comprobación falló (se registra y se sigue). */
  failures: number;
  detail?: string;
}

/** Dependencias de {@link FundamentalsDailyCheck}. */
export interface DailyCheckDeps {
  store: FundamentalsStore;
  sec: SecSource | null;
  /** Solo importa si existe: sin clave no hay refresco de Finnhub. */
  finnhub: FinnhubSource | null;
  queue: FundamentalsQueuePort;
  logger: JobLogger;
  now: () => Date;
}

const DAY_MS = 86_400_000;

/**
 * Comprobación diaria (08:00 UTC) de las ACCIONES seguidas y favoritas.
 *
 * Por cada una pide a la SEC `submissions` (barato) y:
 *
 * - si hay un 10-K o 10-Q con `filed` posterior a `last_filed_at` (o nunca se cargó), encola la
 *   recarga completa (SEC y Finnhub);
 * - si no, encola solo el refresco de Finnhub (las recomendaciones y las fechas cambian a diario).
 *
 * Los jobs de carga son uno por símbolo (con `jobId`), así que no se solapan con una solicitud de la
 * API. Un informe que no trae hechos (por ejemplo, un 10-K/A sin XBRL) no puede dejar la acción
 * recargándose cada día: se recuerda en memoria el último informe por el que ya se recargó.
 */
export class FundamentalsDailyCheck {
  /** Último informe (día `YYYY-MM-DD`) por el que ya se encoló una recarga, por símbolo. */
  private readonly reloadedFor = new Map<string, string>();

  constructor(private readonly deps: DailyCheckDeps) {}

  async run(): Promise<DailyCheckSummary> {
    const { sec, store, queue, logger, now } = this.deps;
    if (!sec) {
      return { checked: 0, reloads: 0, refreshes: 0, failures: 0, detail: 'falta SEC_USER_AGENT' };
    }

    const stocks = await store.listStocksToCheck();
    const summary: DailyCheckSummary = { checked: 0, reloads: 0, refreshes: 0, failures: 0 };
    if (stocks.length === 0) return { ...summary, detail: 'sin acciones seguidas' };

    const tickers = await sec.getTickerMap();
    for (const stock of stocks) {
      if (this.isSettledWithoutData(stock, now())) continue;
      summary.checked++;
      const entry = tickers.get(stock.symbol);
      if (!entry) continue; // La SEC no conoce el ticker: no hay nada que comprobar.
      try {
        const info = parseSubmissions(await sec.getSubmissions(entry.cik));
        const filed = info?.latestFiling?.filingDate;
        if (filed && this.isNewFiling(stock, filed)) {
          this.reloadedFor.set(stock.symbol, filed);
          if (await queue.enqueueLoad({ symbol: stock.symbol, trigger: 'daily' }))
            summary.reloads++;
        } else if (stock.status === 'ready' && this.deps.finnhub) {
          if (await queue.enqueueLoad({ symbol: stock.symbol, trigger: 'finnhub' })) {
            summary.refreshes++;
          }
        }
      } catch (error) {
        summary.failures++;
        logger.warn(
          `${stock.symbol}: no se pudo comprobar si hay un informe nuevo: ${describeError(error)}`,
        );
      }
    }
    return summary;
  }

  /**
   * Una acción sin datos (`unavailable` o `error`) no se reintenta a diario: solo cuando pasan los
   * días tras los que los fundamentales se consideran viejos.
   */
  private isSettledWithoutData(stock: StockToCheck, now: Date): boolean {
    if (stock.status !== 'unavailable' && stock.status !== 'error') return false;
    if (!stock.secFetchedAt) return false;
    return now.getTime() - stock.secFetchedAt.getTime() < FUNDAMENTALS_STALE_DAYS * DAY_MS;
  }

  private isNewFiling(stock: StockToCheck, filed: string): boolean {
    if (this.reloadedFor.get(stock.symbol) === filed) return false;
    if (!stock.lastFiledAt) return true;
    return filed > stock.lastFiledAt.toISOString().slice(0, 10);
  }
}
