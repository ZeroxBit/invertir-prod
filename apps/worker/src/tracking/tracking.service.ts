import { isIrishListed } from '@invertir/market-data';
import { MAX_FAVORITES, WORKER_QUOTE_INTERVAL_KEY } from '@invertir/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { chooseIntervals, readCreditLimits, twelveDataSymbols } from '../config/intervals';
import { withFavorites } from '../config/tracked-symbols';
import type { WorkerConfig } from '../config/env.schema';
import {
  FAVORITE_STORE,
  HEARTBEAT_TTL_SECONDS,
  INSTRUMENT_STORE,
  JOB_NAMES,
  JOB_QUEUE_PORT,
  REDIS_CLIENT,
  TRACKING_STATE,
  WORKER_CONFIG,
} from '../constants';
import type { FavoriteStore, InstrumentStore } from '../db/ports';
import { describeError } from '../jobs/errors';
import type { JobQueuePort } from '../jobs/queue-port';
import { buildSchedulers } from '../jobs/schedule';
import type { JobLogger } from '../jobs/types';
import type { TrackingState } from './tracking-state';

/** Parte de ioredis que usa el servicio para publicar el intervalo de cotizaciones. */
export interface IntervalRedis {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
}

/** Opciones de {@link TrackingService.recalculate}. */
export interface RecalculateOptions {
  /** Encolar `backfill` y un sondeo puntual si hay símbolos nuevos. Por defecto, sí. */
  enqueue?: boolean;
  /** Actualizar los schedulers de BullMQ si cambian los intervalos. Por defecto, sí. */
  reschedule?: boolean;
}

/** Lo que cambió en un recálculo. */
export interface TrackingChange {
  /** Seguidos que no lo eran antes. */
  added: string[];
  /** Seguidos que han dejado de serlo. */
  removed: string[];
  /** `true` si cambió el intervalo de cotizaciones o el del intradía. */
  intervalsChanged: boolean;
}

/**
 * Calcula qué símbolos sigue el worker y con qué intervalos de sondeo, y lo mantiene al día.
 *
 * Seguidos = `TRACKED_SYMBOLS` ∪ ETF irlandeses (si `TRACK_IRISH_ETFS`) ∪ favoritos (tabla
 * `favorites`, solo instrumentos activos). En cada recálculo:
 *
 * 1. lee los favoritos y calcula los seguidos (con `twelvedata` descarta los irlandeses);
 * 2. alinea `is_tracked` en la BD;
 * 3. con un proveedor real, elige los intervalos más cortos que respetan el presupuesto de créditos
 *    (`chooseIntervals`); con el mock los deja como están;
 * 4. si hay símbolos nuevos, encola `backfill` (solo carga a los que no tienen velas) y un
 *    `quotes-poll` puntual con `staleOnly`, y un `daily-sync` de irlandeses si alguno es irlandés;
 * 5. si cambiaron los intervalos, actualiza los schedulers sin lanzar una ejecución inmediata;
 * 6. publica el intervalo de cotizaciones en Redis y deja el resumen en el log.
 *
 * Los recálculos se ejecutan de uno en uno.
 */
@Injectable()
export class TrackingService {
  /** Destino del log (sustituible en los tests). */
  logger: JobLogger = new Logger('Seguimiento');
  private chain: Promise<unknown> = Promise.resolve();
  private lastWarnings = new Set<string>();

  /** Variables de entorno de las que salen los límites del plan (sustituible en los tests). */
  env: Readonly<Record<string, string | undefined>> = process.env;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(TRACKING_STATE) private readonly state: TrackingState,
    @Inject(FAVORITE_STORE) private readonly favorites: FavoriteStore,
    @Inject(INSTRUMENT_STORE) private readonly instruments: InstrumentStore,
    @Inject(JOB_QUEUE_PORT) private readonly queue: JobQueuePort,
    @Inject(REDIS_CLIENT) private readonly redis: IntervalRedis,
  ) {}

  /** Recalcula el seguimiento. `reason` solo sirve para el log. */
  recalculate(reason: string, options: RecalculateOptions = {}): Promise<TrackingChange> {
    const run = this.chain.then(() => this.doRecalculate(reason, options));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async doRecalculate(
    reason: string,
    options: RecalculateOptions,
  ): Promise<TrackingChange> {
    const { config, state } = this;

    const warnings: string[] = [];
    let favorites = await this.favorites.listFavoriteSymbols();
    if (favorites.length > MAX_FAVORITES) {
      warnings.push(
        `Hay ${favorites.length} favoritos y el máximo es ${MAX_FAVORITES}: solo se siguen los ` +
          `primeros ${MAX_FAVORITES}`,
      );
      favorites = favorites.slice(0, MAX_FAVORITES);
    }
    const tracked = withFavorites(config.trackedSymbols, favorites, config.marketDataProvider);
    warnings.push(...tracked.warnings);
    this.reportWarnings(warnings);

    const previous = new Set(state.symbols);
    const next = new Set(tracked.symbols);
    const added = tracked.symbols.filter((symbol) => !previous.has(symbol));
    const removed = state.symbols.filter((symbol) => !next.has(symbol));

    const flagsChanged = await this.instruments.syncTrackedFlags(tracked.symbols);

    const intervals = this.chooseIntervals(tracked.symbols);
    const intervalsChanged =
      intervals.quoteSeconds !== state.quoteIntervalSeconds ||
      intervals.intradaySeconds !== state.intradayIntervalSeconds;

    // Antes de tocar el estado: si falla algo (Redis caído), el siguiente recálculo lo reintenta.
    if (options.enqueue !== false && added.length > 0) await this.enqueueForNew(added);
    if (options.reschedule !== false && intervalsChanged) {
      await this.reschedule(intervals.quoteSeconds, intervals.intradaySeconds);
    }

    state.symbols = tracked.symbols;
    state.favorites = favorites;
    state.quoteIntervalSeconds = intervals.quoteSeconds;
    state.intradayIntervalSeconds = intervals.intradaySeconds;
    await this.publishQuoteInterval();

    const changed = added.length > 0 || removed.length > 0 || intervalsChanged || flagsChanged > 0;
    if (changed || reason === 'arranque') {
      this.logSummary(reason, { added, removed }, intervals);
    } else {
      this.logger.debug(`Seguimiento sin cambios (${reason})`);
    }
    return { added, removed, intervalsChanged };
  }

  /** Intervalos según el proveedor: con el mock, los de la configuración; con uno real, los del presupuesto. */
  private chooseIntervals(symbols: readonly string[]) {
    const { config } = this;
    if (config.marketDataProvider === 'mock') {
      return {
        quoteSeconds: config.quotePollIntervalSeconds,
        intradaySeconds: config.intradaySyncIntervalSeconds,
        estimate: undefined,
        budget: 0,
        fits: true,
      };
    }
    return chooseIntervals({
      symbols: twelveDataSymbols(symbols),
      minQuoteSeconds: config.quotePollIntervalSeconds,
      minIntradaySeconds: config.intradaySyncIntervalSeconds,
      ...readCreditLimits(this.env),
    });
  }

  /** Carga el histórico y la cotización de los seguidos nuevos. */
  private async enqueueForNew(added: readonly string[]): Promise<void> {
    await this.queue.add(JOB_NAMES.backfill);
    if (added.some(isIrishListed)) {
      // Los irlandeses no entran en `quotes-poll`: su cotización viene de `daily-sync`.
      await this.queue.add(JOB_NAMES.dailySync, { scope: 'irish' });
    }
    await this.queue.add(JOB_NAMES.quotesPoll, { staleOnly: true });
  }

  /** Actualiza los schedulers de los intervalos que cambiaron (sin ejecución inmediata). */
  private async reschedule(quoteSeconds: number, intradaySeconds: number): Promise<void> {
    const { state } = this;
    const changed = new Set<string>();
    if (quoteSeconds !== state.quoteIntervalSeconds) changed.add('quotes-poll');
    if (intradaySeconds !== state.intradayIntervalSeconds) changed.add('intraday-sync');
    const definitions = buildSchedulers({
      quotePollIntervalSeconds: quoteSeconds,
      intradaySyncIntervalSeconds: intradaySeconds,
    });
    for (const definition of definitions.filter((item) => changed.has(item.id))) {
      await this.queue.ensureScheduler(definition.id, definition.repeat, {
        name: definition.name,
        ...(definition.data ? { data: definition.data } : {}),
      });
    }
  }

  /** `SET worker:quote-interval-seconds <segundos> EX 120`; el latido lo renueva. Nunca lanza. */
  async publishQuoteInterval(): Promise<void> {
    try {
      await this.redis.set(
        WORKER_QUOTE_INTERVAL_KEY,
        String(this.state.quoteIntervalSeconds),
        'EX',
        HEARTBEAT_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`No se pudo publicar el intervalo de cotizaciones: ${describeError(error)}`);
    }
  }

  private logSummary(
    reason: string,
    change: { added: readonly string[]; removed: readonly string[] },
    intervals: ReturnType<TrackingService['chooseIntervals']>,
  ): void {
    const { config, state } = this;
    const diff = [
      ...change.added.map((symbol) => `+${symbol}`),
      ...change.removed.map((symbol) => `-${symbol}`),
    ];
    const irish = state.symbols.filter(isIrishListed).length;
    this.logger.log(
      `Seguimiento (${reason}): ${state.symbols.length} símbolos seguidos` +
        ` (${state.favorites.length} favoritos, ${irish} ETF irlandeses)` +
        (diff.length > 0 ? `; cambios: ${diff.join(' ')}` : '') +
        `; cotizaciones cada ${state.quoteIntervalSeconds} s e intradía cada ` +
        `${state.intradayIntervalSeconds} s`,
    );
    if (config.marketDataProvider === 'mock' || !intervals.estimate) return;

    const { estimate, budget, fits } = intervals;
    this.logger.log(
      `Gasto estimado de Twelve Data: ${estimate.total} de ${estimate.limit} créditos al día ` +
        `(tope del 90 %: ${Math.floor(budget)}; cotizaciones ${estimate.quotes}, intradía ` +
        `${estimate.intraday}, diarias ${estimate.daily})`,
    );
    const raised: string[] = [];
    if (intervals.quoteSeconds > config.quotePollIntervalSeconds) {
      raised.push(`cotizaciones ${config.quotePollIntervalSeconds} → ${intervals.quoteSeconds} s`);
    }
    if (intervals.intradaySeconds > config.intradaySyncIntervalSeconds) {
      raised.push(
        `intradía ${config.intradaySyncIntervalSeconds} → ${intervals.intradaySeconds} s`,
      );
    }
    if (raised.length > 0) {
      this.logger.warn(
        `Con ${twelveDataSymbols(state.symbols).length} símbolos de Twelve Data los intervalos mínimos ` +
          `no caben en el presupuesto y se suben: ${raised.join(', ')}`,
      );
    }
    if (!fits) {
      this.logger.error(
        `Ni con los intervalos máximos (${intervals.quoteSeconds} s de cotizaciones y ` +
          `${intervals.intradaySeconds} s de intradía) caben ${twelveDataSymbols(state.symbols).length} ` +
          `símbolos en el presupuesto: se gastarían unos ${estimate.total} créditos al día y el tope es ` +
          `${Math.floor(budget)}. Quita favoritos o símbolos de TRACKED_SYMBOLS; mientras tanto el ` +
          'limitador diario protege el cupo y los jobs fallarán con budget_exhausted al agotarlo.',
      );
    }
  }

  /** Registra solo las advertencias nuevas: el recálculo periódico no debe repetirlas cada 5 minutos. */
  private reportWarnings(warnings: readonly string[]): void {
    const fresh = warnings.filter((warning) => !this.lastWarnings.has(warning));
    this.lastWarnings = new Set(warnings);
    for (const warning of fresh) this.logger.warn(warning);
  }
}
