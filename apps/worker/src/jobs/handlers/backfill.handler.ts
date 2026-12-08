import { isIrishListed, supportsIntraday, type MarketDataProvider } from '@invertir/market-data';
import type { Candle } from '@invertir/shared';

import { BACKFILL_CANDLE_LIMIT } from '../../constants';
import type { BackfillState, CandleStore, PortfolioStore } from '../../db/ports';
import type { CandleInterval } from '../../db/sql';
import { fillDailyGap, isBehind } from '../daily-gap';
import { blamesSymbol, classifyError } from '../errors';
import { HISTORY_RETRY_WINDOW_SECONDS, type HistoryRetryGuard } from '../history-retry-guard';
import { JobRun } from '../job-run';
import type { HandlerContext, JobHandler, JobSummary } from '../types';

/** Dependencias de {@link BackfillHandler}. */
export interface BackfillDeps extends HandlerContext {
  provider: MarketDataProvider;
  candles: CandleStore;
  /**
   * Pares de divisas que solo se cargan con vela diaria (los del portafolio) en este momento; cambian
   * sin reiniciar. No son `is_tracked`.
   */
  getDailyOnlySymbols: () => readonly string[];
  /**
   * Instrumentos con operaciones pasadas (posiciones cerradas) de los que solo se carga el histórico
   * `1d`, sin seguirlos; cambian sin reiniciar. No son `is_tracked`.
   */
  getHistoryOnlySymbols: () => readonly string[];
  /** Fecha de la última operación de cada instrumento (para ver si a su histórico le falta un tramo). */
  portfolio: Pick<PortfolioStore, 'lastTransactionDates'>;
  /** Freno de los reintentos de las cargas de histórico diario que se piden por iniciativa del worker. */
  retryGuard: HistoryRetryGuard;
}

/** Aviso de que el proveedor no devolvió nada útil (y no se vuelve a pedir en 24 h). */
function emptyMessage(symbol: string, since?: Date): string {
  const what = since
    ? `velas diarias de ${symbol} posteriores al ${since.toISOString().slice(0, 10)}`
    : `velas diarias de ${symbol}`;
  return (
    `el proveedor no tiene ${what}: no se vuelve a intentar hasta dentro de ` +
    `${HISTORY_RETRY_WINDOW_SECONDS / 3600} h`
  );
}

/**
 * `backfill`: carga el histórico de los símbolos seguidos que todavía no tienen velas, o al que le
 * falta un tramo.
 *
 * - Velas `1d` (hasta 5000; de los ETF irlandeses, lo que dé el adaptador).
 * - Velas `1m` (hasta 5000) solo si el símbolo tiene intradía (los ETF irlandeses no).
 * - Los pares de divisas que solo sirven para convertir el portafolio (`getDailyOnlySymbols`) cargan
 *   únicamente las velas `1d`: 1 crédito.
 * - Los instrumentos con operaciones pasadas que no se siguen (`getHistoryOnlySymbols`) también
 *   cargan solo `1d` (1 crédito), para que el gráfico del portafolio no tenga huecos. No se
 *   refrescan: les basta el histórico hasta su última operación.
 *
 * Histórico atrasado: si lo guardado ya tiene velas pero la última es anterior en más de
 * `DAILY_GAP_DAYS` (7) días a "ahora" (o, en las posiciones cerradas, a su última operación), falta un
 * tramo que `daily-sync` (solo repone las 10 últimas sesiones) no cubre. Ocurre al volver a seguir un
 * símbolo que se dejó de seguir (una alerta disparada y reactivada semanas después) o tras una parada
 * larga del worker, sea cual sea el motivo. Se piden las velas que hacen falta (1 crédito, ver
 * `fillDailyGap`), con la comprobación de split. Como el `backfill` corre al arrancar, tras cada
 * `catalog-sync` y al aparecer un símbolo nuevo, ningún hueco espera más de un día.
 *
 * Las cargas diarias que decide el worker por su cuenta (las de posiciones cerradas y los huecos) no
 * se repiten sin fin si el proveedor falla o no tiene datos: `retryGuard` las limita (3 fallos seguidos,
 * o uno definitivo, y espera de 24 h). Lo mismo vale para la carga inicial de los ETF irlandeses
 * (Alpha Vantage: 25 peticiones diarias para todos), con el mismo contador que `daily-sync`: entre los
 * dos jobs un ETF roto no gasta más de 3 peticiones antes de que actúe el freno.
 *
 * Es reanudable: solo toca lo que falta, así que un reintento del job no repite lo ya cargado ni
 * gasta créditos de más. Por eso un fallo reintentable parcial también reintenta el job.
 */
export class BackfillHandler implements JobHandler {
  constructor(private readonly deps: BackfillDeps) {}

  async run(): Promise<JobSummary> {
    const { provider, candles, logger, retryGuard } = this.deps;
    const now = this.deps.now();
    const historyOnly = new Set(this.deps.getHistoryOnlySymbols());
    const isHistory = (state: BackfillState) => state.dailyOnly && historyOnly.has(state.symbol);
    const needs1m = (state: BackfillState) =>
      !state.dailyOnly && !state.has1m && supportsIntraday(state.symbol);

    const states = await candles.backfillState([
      ...this.deps.getDailyOnlySymbols(),
      ...historyOnly,
    ]);
    // Solo se consultan las operaciones si alguna posición cerrada ya tiene velas que comparar.
    const lastTrades = states.some((state) => isHistory(state) && state.last1d !== null)
      ? await this.deps.portfolio.lastTransactionDates()
      : new Map<string, Date>();
    /** Última vela diaria guardada si va tan atrasada que falta un tramo; si no, `undefined`. */
    const gapFrom = (state: BackfillState): Date | undefined => {
      if (state.last1d === null) return undefined;
      const reference = isHistory(state) ? lastTrades.get(state.symbol) : now;
      if (reference === undefined) return undefined;
      return isBehind(state.last1d, reference.getTime() < now.getTime() ? reference : now)
        ? state.last1d
        : undefined;
    };
    const pending = states.filter(
      (state) => !state.has1d || needs1m(state) || gapFrom(state) !== undefined,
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

    const waiting: string[] = [];
    for (const state of pending) {
      if (this.deps.isStopping()) {
        logger.warn(
          'backfill: interrumpido por el apagado; el resto queda para el próximo arranque',
        );
        break;
      }
      const last = gapFrom(state);
      // La carga inicial de un seguido o un par no se frena (la pide el usuario o la configuración);
      // las que decide el worker (histórico de posiciones cerradas, huecos) sí. También la de los ETF
      // irlandeses: su serie completa cuesta una de las 25 peticiones diarias de Alpha Vantage y, sin
      // velas, se volvería a pedir en cada arranque (la caché del proveedor es de memoria).
      const irishInitial = !state.has1d && isIrishListed(state.symbol);
      const guarded = last !== undefined || (!state.has1d && isHistory(state)) || irishInitial;
      if (guarded && (await retryGuard.isBlocked(state.symbol))) {
        waiting.push(state.symbol);
      } else if (!state.has1d) {
        if (isHistory(state) || irishInitial) {
          rows +=
            (await this.loadGuarded(
              run,
              state,
              () => this.fetchFull(state),
              emptyMessage(state.symbol),
            )) ?? 0;
        } else {
          await load(state.id, state.symbol, '1d');
        }
      } else if (last !== undefined) {
        logger.log(
          `backfill: a las velas diarias de ${state.symbol} les falta un tramo (la última guardada es ` +
            `del ${last.toISOString().slice(0, 10)}): se piden las que faltan`,
        );
        rows +=
          (await this.loadGuarded(
            run,
            state,
            () => fillDailyGap(this.deps, state, last, now),
            emptyMessage(state.symbol, last),
          )) ?? 0;
      }
      if (needs1m(state)) await load(state.id, state.symbol, '1m');
    }

    if (waiting.length > 0) {
      logger.warn(
        `backfill: no se carga el histórico diario de ${waiting.join(', ')}: ya falló en intentos ` +
          `recientes y no se vuelve a pedir hasta pasadas ${HISTORY_RETRY_WINDOW_SECONDS / 3600} h ` +
          'del último fallo',
      );
    }
    run.finish({ retryPartial: true });
    return {
      symbols: pending.length - waiting.length,
      rows,
      failures: run.failures.length,
      ...(waiting.length > 0
        ? { detail: `${waiting.length} en espera tras fallos recientes` }
        : {}),
    };
  }

  /** Histórico diario completo (carga inicial). */
  private fetchFull(state: BackfillState): Promise<readonly Candle[]> {
    return this.deps.provider.getCandles(state.symbol, '1d', { limit: BACKFILL_CANDLE_LIMIT });
  }

  /**
   * Carga diaria que el worker decide por su cuenta: anota el fallo en el freno de reintentos
   * (definitivo si el símbolo no existe o el plan no lo incluye, o si el proveedor no devuelve velas;
   * transitorio si no). `budget_exhausted`, `auth` y `rate_limit` no cuentan (ver {@link blamesSymbol}):
   * no es culpa del símbolo y se recuperan solos.
   */
  private async loadGuarded(
    run: JobRun,
    state: BackfillState,
    fetch: () => Promise<readonly Candle[]>,
    emptyMessage: string,
  ): Promise<number | undefined> {
    const { candles, logger, retryGuard } = this.deps;
    return run.attempt(`velas 1d de ${state.symbol}`, async () => {
      try {
        const fetched = await fetch();
        if (fetched.length === 0) {
          await retryGuard.recordFailure(state.symbol, true);
          logger.warn(`backfill: ${emptyMessage}`);
          return 0;
        }
        return await candles.upsert('1d', state.id, fetched);
      } catch (error) {
        if (blamesSymbol(error)) {
          await retryGuard.recordFailure(state.symbol, classifyError(error) === 'skip');
        }
        throw error;
      }
    });
  }
}
