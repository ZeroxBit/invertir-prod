import {
  isIrishListed,
  MarketDataError,
  supportsIntraday,
  type MarketDataProvider,
} from '@invertir/market-data';
import type { Candle, Quote } from '@invertir/shared';

import {
  BACKFILL_CANDLE_LIMIT,
  DAILY_SYNC_CANDLE_LIMIT,
  type DailySyncScope,
  type JobData,
} from '../../constants';
import type { DataKind } from '../../data-kind/data-kind';
import type { CandleStore, InstrumentStore, TrackedInstrument } from '../../db/ports';
import { blamesSymbol, classifyError, isRateLimit } from '../errors';
import { JobRun } from '../job-run';
import type { QuoteSink } from '../quote-sink';
import { fillDailyGap, isBehind } from '../daily-gap';
import type { DailySyncMarker } from '../daily-sync-marker';
import { HISTORY_RETRY_WINDOW_SECONDS, type HistoryRetryGuard } from '../history-retry-guard';
import { canHaveSplit, comparedSessions, detectSplit } from '../split-detection';
import type { HandlerContext, JobHandler, JobSummary } from '../types';

/** Dependencias de {@link DailySyncHandler}. */
export interface DailySyncDeps extends HandlerContext {
  provider: MarketDataProvider;
  instruments: InstrumentStore;
  candles: CandleStore;
  sink: QuoteSink;
  /**
   * Pares de divisas que solo se cargan con vela diaria (los del portafolio) en este momento; cambian
   * sin reiniciar. No son `is_tracked`.
   */
  getDailyOnlySymbols: () => readonly string[];
  /** Dónde se anota que el job terminó bien (el arranque lo usa para recuperar los perdidos). */
  marker: DailySyncMarker;
  /** Tipo de datos con el que corre el worker (`mock` o `real`); va en la marca. */
  dataKind: DataKind;
  /**
   * Freno de los reintentos de los ETF irlandeses (el mismo que usa `backfill`): un ETF que falla no
   * se vuelve a pedir en cada arranque, solo en la ejecución programada.
   */
  retryGuard: HistoryRetryGuard;
}

/**
 * `daily-sync`: velas diarias recientes (10) de los seguidos.
 *
 * - `markets` (22:15 UTC): acciones, ETF, divisas y cripto, más los pares de divisas que solo sirven
 *   para convertir el portafolio. La vela del día ya está cerrada o, en divisas y cripto, casi; el
 *   upsert la corrige al día siguiente.
 * - `irish` (07:00 UTC): los ETF irlandeses, que van por Alpha Vantage. Pide primero la cotización
 *   (que se escribe en Redis, pub/sub y `quotes_latest`, como en `quotes-poll`) y luego las velas
 *   diarias: salen de la misma petición, porque el adaptador guarda la serie en memoria. Así cada
 *   ETF gasta UNA petición de las 25 diarias.
 *
 * Recarga por split: las velas del proveedor vienen ajustadas, pero solo se reescriben las 10
 * últimas, así que tras un split lo anterior queda en la escala vieja (un salto falso en los
 * gráficos). Antes de escribir se comparan los cierres guardados con los nuevos (ver
 * {@link detectSplit}); si hay un split se recarga el histórico diario completo del símbolo (1
 * crédito, como `backfill`) y queda en el log. Los ETF irlandeses (Alpha Vantage) no vienen
 * ajustados y quedan fuera.
 *
 * Cuota de Alpha Vantage (25 peticiones al día para todos los irlandeses): la consulta de `irish`
 * que encola el arranque o un símbolo recién seguido lleva `symbols` (solo los que no tienen
 * cotización de hoy, no todos) y respeta el freno de `retryGuard`; la programada de las 07:00 UTC
 * (`force`) pide todos y los intenta aunque estén frenados. Se pide un ETF tras otro
 * (`getQuotes([símbolo])`: una petición cada uno, y con un solo símbolo el proveedor lanza el error
 * real), y cada cotización se escribe en cuanto llega, así que un corte a mitad no pierde las ya
 * recibidas. Según el error del ETF:
 *
 * - `budget_exhausted` o `auth` (cupo agotado, clave inválida): el job se detiene y no cuenta para el
 *   freno de ninguno, ni del ETF que lo recibió ni de los que no se pidieron;
 * - `rate_limit`: se deja de pedir igual que con el cupo y tampoco cuenta (ver {@link blamesSymbol});
 *   los que no se pidieron se reintentan en el siguiente arranque o a las 07:00 UTC;
 * - fallo propio del ETF (`not_found`, `plan`...) o la respuesta vacía: definitivo, frenado 24 h;
 * - fallo transitorio (red, 5xx, el `Invalid API call` intermitente): suma uno de tres;
 * - éxito: deja limpio el freno.
 *
 * Solo si llega la cotización se piden las velas (salen de la misma serie, que el proveedor tiene en
 * caché: no cuestan otra petición); el fallo de un ETF no se guarda en caché, así que no se pide nada
 * más de él. Cada ETF que falla deja UN aviso en el log (el de la unidad de trabajo).
 *
 * Marca: al terminar bien, anota en `marker` cuándo (ver {@link DailySyncHandler.recordDone}).
 *
 * Hueco: si la última vela guardada es tan antigua que las 10 nuevas ni la tocan (más de 7 días
 * antes de la primera), escribirlas dejaría un tramo sin velas en medio. Lo normal es que `backfill`
 * lo repare antes (corre al arrancar, tras `catalog-sync` y al volver a seguir un símbolo), pero si no
 * pudo (porque falló y su freno de reintentos lo dejó en espera) lo cubre aquí `fillDailyGap`.
 */
export class DailySyncHandler implements JobHandler {
  constructor(private readonly deps: DailySyncDeps) {}

  async run(data: JobData): Promise<JobSummary> {
    const scope: DailySyncScope = data.scope ?? 'markets';
    const tracked = await this.deps.instruments.listTracked();
    if (scope === 'irish') {
      const irish = tracked.filter((instrument) => isIrishListed(instrument.symbol));
      const wanted = data.symbols === undefined ? undefined : new Set(data.symbols);
      return this.runIrish(
        irish.filter((instrument) => wanted === undefined || wanted.has(instrument.symbol)),
        data.force === true,
      );
    }
    const markets = tracked.filter((instrument) => supportsIntraday(instrument.symbol));
    // Los pares solo diarios no son `is_tracked`: se piden aparte (los que ya se siguen no se repiten).
    const dailyOnly = (
      await this.deps.instruments.listActiveBySymbols(this.deps.getDailyOnlySymbols())
    ).filter((pair) => !markets.some((instrument) => instrument.id === pair.id));
    return this.runMarkets([...markets, ...dailyOnly]);
  }

  private async runMarkets(instruments: TrackedInstrument[]): Promise<JobSummary> {
    if (instruments.length === 0) {
      return { symbols: 0, rows: 0, failures: 0, detail: 'sin símbolos seguidos' };
    }
    const run = new JobRun('daily-sync', this.deps.logger);
    const { rows, interrupted } = await this.syncDailyCandles(run, instruments);
    run.finish();
    await this.recordDone('markets', run, interrupted);
    return { symbols: instruments.length, rows, failures: run.failures.length };
  }

  private async runIrish(tracked: TrackedInstrument[], force: boolean): Promise<JobSummary> {
    const { logger, retryGuard } = this.deps;
    if (tracked.length === 0) {
      return { symbols: 0, rows: 0, failures: 0, detail: 'sin ETF irlandeses seguidos' };
    }

    // Los frenados por fallos recientes no se piden (salvo en la programada): un ETF roto gastaría
    // la cuota de todos en cada arranque.
    const braked: string[] = [];
    const instruments: TrackedInstrument[] = [];
    for (const instrument of tracked) {
      if (!force && (await retryGuard.isBlocked(instrument.symbol))) braked.push(instrument.symbol);
      else instruments.push(instrument);
    }
    if (braked.length > 0) {
      logger.warn(
        `daily-sync (ETF irlandeses): no se piden ${braked.join(', ')}: ya fallaron en intentos ` +
          `recientes y no se vuelven a pedir hasta pasadas ${HISTORY_RETRY_WINDOW_SECONDS / 3600} h ` +
          'del último fallo (la consulta de las 07:00 UTC sí lo intenta)',
      );
    }
    if (instruments.length === 0) {
      return {
        symbols: 0,
        rows: 0,
        failures: 0,
        detail: `${braked.length} en espera tras fallos recientes`,
      };
    }

    const run = new JobRun('daily-sync (ETF irlandeses)', logger);
    let rows = 0;
    let interrupted = false;
    const notRequested: string[] = [];
    for (const [index, instrument] of instruments.entries()) {
      if (this.deps.isStopping()) {
        logger.warn('daily-sync: interrumpido por el apagado');
        interrupted = true;
        break;
      }
      const rest = instruments.slice(index + 1).map((item) => item.symbol);
      let cut = false;
      try {
        const written = await run.attempt(
          `cotización y velas de ${instrument.symbol}`,
          async () => {
            try {
              return await this.syncIrishEtf(instrument);
            } catch (error) {
              cut = isRateLimit(error);
              throw error;
            }
          },
        );
        rows += written ?? 0;
      } catch (error) {
        // Cupo agotado o clave inválida: el job se detiene (los ETF ya escritos quedaron guardados).
        if (rest.length > 0) logger.warn(describeNotRequested(rest));
        throw error;
      }
      if (cut) {
        notRequested.push(...rest);
        if (rest.length > 0) logger.warn(describeNotRequested(rest));
        break;
      }
    }

    run.finish();
    if (run.failures.length === 0 && notRequested.length === 0) {
      await this.recordDone('irish', run, interrupted);
    }
    const waiting = [
      ...(braked.length > 0 ? [`${braked.length} en espera tras fallos recientes`] : []),
      ...(notRequested.length > 0 ? [`${notRequested.length} sin pedir por el límite`] : []),
    ];
    return {
      symbols: instruments.length,
      rows,
      failures: run.failures.length,
      ...(waiting.length > 0 ? { detail: waiting.join('; ') } : {}),
    };
  }

  /**
   * Un ETF irlandés: su cotización (1 petición), que se escribe en el acto, y sus velas diarias (de la
   * serie que el proveedor ya tiene en caché). Anota el resultado en el freno de reintentos.
   *
   * @returns Filas escritas (la cotización cuenta como una).
   */
  private async syncIrishEtf(instrument: TrackedInstrument): Promise<number> {
    const { provider, sink, candles, retryGuard } = this.deps;
    const { symbol } = instrument;
    const quote = await this.askProvider(symbol, async (): Promise<Quote> => {
      const found = (await provider.getQuotes([symbol])).find((item) => item.symbol === symbol);
      // Sin error pero sin cotización: el proveedor no tiene el símbolo, y repetirlo no lo arregla.
      if (found === undefined) {
        throw new MarketDataError('not_found', `el proveedor no devolvió cotización de ${symbol}`);
      }
      return found;
    });
    await sink.write([quote], new Map([[symbol, instrument.id]]));
    const fetched = await this.askProvider(symbol, () =>
      provider.getCandles(symbol, '1d', { limit: DAILY_SYNC_CANDLE_LIMIT }),
    );
    const written = await candles.upsert(
      '1d',
      instrument.id,
      await this.completeWindow(instrument, fetched),
    );
    await retryGuard.recordSuccess(symbol);
    return written + 1;
  }

  /**
   * Pide algo al proveedor para un ETF y, si falla, lo anota en el freno de reintentos: definitivo si
   * el fallo es propio del ETF, uno más si es transitorio y nada si no es culpa suya (cupo agotado,
   * clave inválida, límite de frecuencia). Vuelve a lanzar el error.
   */
  private async askProvider<T>(symbol: string, request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      if (blamesSymbol(error)) {
        await this.deps.retryGuard.recordFailure(symbol, classifyError(error) === 'skip');
      }
      throw error;
    }
  }

  /** Velas `1d` recientes de cada instrumento; devuelve las filas escritas y si se interrumpió. */
  private async syncDailyCandles(
    run: JobRun,
    instruments: TrackedInstrument[],
  ): Promise<{ rows: number; interrupted: boolean }> {
    const { provider, candles, logger } = this.deps;
    let rows = 0;
    let interrupted = false;
    for (const instrument of instruments) {
      if (this.deps.isStopping()) {
        logger.warn('daily-sync: interrumpido por el apagado');
        interrupted = true;
        break;
      }
      const written = await run.attempt(`velas 1d de ${instrument.symbol}`, async () => {
        const fetched = await provider.getCandles(instrument.symbol, '1d', {
          limit: DAILY_SYNC_CANDLE_LIMIT,
        });
        return candles.upsert('1d', instrument.id, await this.completeWindow(instrument, fetched));
      });
      rows += written ?? 0;
    }
    return { rows, interrupted };
  }

  /**
   * Anota que el job terminó bien, para que el arranque no lo repita. Solo se llama si el job no lanzó
   * (`run.finish()` ya lanza cuando todo falla o falla algo que `abort`a). Con fallos parciales:
   *
   * - un fallo propio del símbolo (`not_found`, `plan`...) no impide la marca: repetir el job en cada
   *   reinicio no lo arreglaría y gastaría créditos en los demás; la próxima pasada programada y la
   *   detección de huecos de `backfill` lo reintentan;
   * - si fallaron por causas transitorias (red, límites, 5xx) la mitad de las unidades o más, no se da
   *   por buena: probablemente era una caída y el próximo arranque lo reintenta;
   * - una ejecución interrumpida por el apagado tampoco se anota: terminó a medias.
   */
  private async recordDone(
    scope: DailySyncScope,
    run: JobRun,
    interrupted: boolean,
  ): Promise<void> {
    const { logger, marker, dataKind } = this.deps;
    if (interrupted || this.deps.isStopping()) return;
    const units = run.succeeded + run.failures.length;
    if (run.transientFailures * 2 >= units) {
      logger.warn(
        `daily-sync (${scope}): fallaron ${run.transientFailures} de ${units} por causas transitorias: ` +
          'no se da por hecho y se reintentará al arrancar el worker',
      );
      return;
    }
    await marker.record(scope, dataKind, this.deps.now());
  }

  /**
   * Las velas que hay que escribir: las recién descargadas o, si falta un tramo entre lo guardado y
   * ellas, las que lo cubren; o, si los cierres guardados delatan un split, el histórico diario
   * completo. Si la recarga falla no se escribe nada (ni siquiera las 10 nuevas): así el desajuste
   * sigue siendo detectable en la próxima ejecución.
   */
  private async completeWindow(
    instrument: TrackedInstrument,
    fetched: readonly Candle[],
  ): Promise<readonly Candle[]> {
    const { provider, candles, logger } = this.deps;
    if (fetched.length === 0) return fetched;

    const oldest = fetched.reduce((min, candle) => Math.min(min, candle.time), Infinity);
    const last = (await candles.lastTimes('1d', [instrument.id])).get(instrument.id);
    if (last && isBehind(last, new Date(oldest * 1000))) {
      logger.warn(
        `daily-sync: a las velas diarias de ${instrument.symbol} les falta un tramo (la última ` +
          `guardada es del ${last.toISOString().slice(0, 10)}): se piden las que faltan`,
      );
      const gap = await fillDailyGap(this.deps, instrument, last, this.deps.now());
      return gap.length > 0 ? gap : fetched;
    }

    if (isIrishListed(instrument.symbol) || !canHaveSplit(instrument.type)) return fetched;

    const stored = await candles.closesAt(instrument.id, comparedSessions(fetched));
    const suspicion = detectSplit(stored, fetched);
    if (!suspicion) return fetched;

    logger.warn(
      `daily-sync: ${instrument.symbol} parece haber tenido un split (las velas guardadas valen ` +
        `${Number(suspicion.ratio.toFixed(4))} veces las nuevas en las ${suspicion.sessions} ` +
        'sesiones comparadas): se recarga el histórico diario completo',
    );
    const full = await provider.getCandles(instrument.symbol, '1d', {
      limit: BACKFILL_CANDLE_LIMIT,
    });
    if (full.length < fetched.length) {
      throw new Error(
        `la recarga del histórico de ${instrument.symbol} devolvió solo ${full.length} velas`,
      );
    }
    logger.log(
      `daily-sync: histórico diario de ${instrument.symbol} recargado (${full.length} velas)`,
    );
    return full;
  }
}

/** Aviso de los ETF irlandeses que no se piden porque el cupo o el límite cortó la consulta. */
function describeNotRequested(symbols: readonly string[]): string {
  return (
    `daily-sync (ETF irlandeses): no se piden ${symbols.join(', ')}: la consulta se cortó por el ` +
    'cupo o el límite del proveedor. No cuenta para el freno de reintentos; se pedirán en el ' +
    'siguiente arranque o a las 07:00 UTC'
  );
}
