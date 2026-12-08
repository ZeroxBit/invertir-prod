import { isIrishListed } from '@invertir/market-data';
import {
  MAX_ALERTS,
  MAX_FAVORITES,
  MAX_OPEN_POSITIONS,
  WORKER_QUOTE_INTERVAL_KEY,
  fxPairsFor,
} from '@invertir/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { counted } from '../common/plural';
import { chooseIntervals, readCreditLimits, twelveDataSymbols } from '../config/intervals';
import { withSources } from '../config/tracked-symbols';
import type { WorkerConfig } from '../config/env.schema';
import {
  ALERT_STORE,
  FAVORITE_STORE,
  HEARTBEAT_TTL_SECONDS,
  INSTRUMENT_STORE,
  JOB_NAMES,
  JOB_QUEUE_PORT,
  PORTFOLIO_STORE,
  REDIS_CLIENT,
  TRACKING_STATE,
  WORKER_CONFIG,
} from '../constants';
import type { AlertStore, FavoriteStore, InstrumentStore, PortfolioStore } from '../db/ports';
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
  /** Pares de divisas que ahora se cargan solo con vela diaria y antes no. */
  dailyOnlyAdded: string[];
  /** Pares de divisas que han dejado de cargarse solo con vela diaria. */
  dailyOnlyRemoved: string[];
  /** Instrumentos con operaciones cuyo histórico diario se carga ahora (una vez) y antes no. */
  historyOnlyAdded: string[];
  /** Instrumentos que han dejado de estar en ese caso (pasaron a seguirse o ya no tienen operaciones). */
  historyOnlyRemoved: string[];
  /** `true` si cambió el intervalo de cotizaciones o el del intradía. */
  intervalsChanged: boolean;
}

/** Recorta una lista de la BD a su máximo y, si se pasa, añade el aviso. */
function capped(
  symbols: readonly string[],
  max: number,
  noun: string,
  warnings: string[],
): string[] {
  if (symbols.length <= max) return [...symbols];
  warnings.push(
    `Hay ${symbols.length} ${noun} y el máximo es ${max}: solo se siguen los primeros ${max}`,
  );
  return symbols.slice(0, max);
}

/**
 * Calcula qué símbolos sigue el worker y con qué intervalos de sondeo, y lo mantiene al día.
 *
 * Seguidos = `TRACKED_SYMBOLS` ∪ ETF irlandeses (si `TRACK_IRISH_ETFS`) ∪ favoritos ∪ posiciones
 * abiertas (calculadas con las operaciones) ∪ instrumentos con alguna alerta `active`; solo
 * instrumentos activos del catálogo. Además, los pares de divisas que hacen falta para convertir el
 * portafolio (`fxPairsFor` de las divisas de los instrumentos con operaciones) que no se siguen del
 * todo se cargan SOLO con vela diaria (`TrackingState.dailyOnly`; sin `is_tracked`). En cada
 * recálculo:
 *
 * 1. lee los orígenes y calcula los seguidos (con `twelvedata` descarta los irlandeses);
 * 2. alinea `is_tracked` en la BD;
 * 3. con un proveedor real, elige los intervalos más cortos que respetan el presupuesto de créditos
 *    (`chooseIntervals`; cada par solo diario cuenta 1 crédito al día); con el mock los deja como
 *    están;
 * 4. si hay símbolos o pares nuevos, encola `backfill` (solo carga a los que no tienen velas); con
 *    símbolos nuevos, además un `quotes-poll` puntual con `staleOnly` y un `daily-sync` de
 *    irlandeses si alguno es irlandés;
 * 5. si cambiaron los intervalos, actualiza los schedulers sin lanzar una ejecución inmediata;
 * 6. publica el intervalo de cotizaciones en Redis y deja el resumen en el log.
 *
 * Los recálculos se ejecutan de uno en uno.
 *
 * Histórico de operaciones pasadas: los instrumentos activos con alguna operación que no se siguen
 * (la posición está cerrada) y no son pares de divisas solo diarios entran en
 * `TrackingState.historyOnly`. Su histórico diario se carga UNA vez con `backfill` (1 crédito por
 * símbolo, solo `1d`; sin cotizaciones, sin intradía, sin `is_tracked` y sin `daily-sync`), y el
 * `backfill` solo toca los que aún no tienen velas (o cuyas velas terminan antes de su última
 * operación). Solo se encola al aparecer uno nuevo, no en cada recálculo. Esa carga puntual no entra
 * en la estimación diaria de créditos.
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
    @Inject(PORTFOLIO_STORE) private readonly portfolio: PortfolioStore,
    @Inject(ALERT_STORE) private readonly alerts: AlertStore,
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
    const favorites = capped(
      await this.favorites.listFavoriteSymbols(),
      MAX_FAVORITES,
      'favoritos',
      warnings,
    );
    const positions = capped(
      await this.portfolio.listOpenPositionSymbols(),
      MAX_OPEN_POSITIONS,
      'posiciones abiertas',
      warnings,
    );
    const alerts = capped(
      await this.alerts.listActiveAlertSymbols(),
      MAX_ALERTS,
      'instrumentos con alerta activa',
      warnings,
    );
    const tracked = withSources(
      config.trackedSymbols,
      [
        { label: 'favorito', symbols: favorites },
        { label: 'posición abierta', symbols: positions },
        { label: 'alerta activa', symbols: alerts },
      ],
      config.marketDataProvider,
    );
    warnings.push(...tracked.warnings);
    const dailyOnly = await this.findDailyOnlyPairs(tracked.symbols, warnings);
    const historyOnly = await this.findHistoryOnly(tracked.symbols, dailyOnly, warnings);
    this.reportWarnings(warnings);

    const previous = new Set(state.symbols);
    const next = new Set(tracked.symbols);
    const added = tracked.symbols.filter((symbol) => !previous.has(symbol));
    const removed = state.symbols.filter((symbol) => !next.has(symbol));
    const previousDailyOnly = new Set(state.dailyOnly);
    const nextDailyOnly = new Set(dailyOnly);
    const dailyOnlyAdded = dailyOnly.filter((symbol) => !previousDailyOnly.has(symbol));
    const dailyOnlyRemoved = state.dailyOnly.filter((symbol) => !nextDailyOnly.has(symbol));
    const previousHistoryOnly = new Set(state.historyOnly);
    const nextHistoryOnly = new Set(historyOnly);
    const historyOnlyAdded = historyOnly.filter((symbol) => !previousHistoryOnly.has(symbol));
    const historyOnlyRemoved = state.historyOnly.filter((symbol) => !nextHistoryOnly.has(symbol));

    const flagsChanged = await this.instruments.syncTrackedFlags(tracked.symbols);

    const intervals = this.chooseIntervals(tracked.symbols, dailyOnly);
    const intervalsChanged =
      intervals.quoteSeconds !== state.quoteIntervalSeconds ||
      intervals.intradaySeconds !== state.intradayIntervalSeconds;

    // Antes de tocar el estado: si falla algo (Redis caído), el siguiente recálculo lo reintenta.
    if (
      options.enqueue !== false &&
      (added.length > 0 || dailyOnlyAdded.length > 0 || historyOnlyAdded.length > 0)
    ) {
      await this.enqueueForNew(added);
    }
    if (options.reschedule !== false && intervalsChanged) {
      await this.reschedule(intervals.quoteSeconds, intervals.intradaySeconds);
    }

    state.symbols = tracked.symbols;
    state.favorites = favorites;
    state.positions = positions;
    state.alerts = alerts;
    state.dailyOnly = dailyOnly;
    state.historyOnly = historyOnly;
    state.quoteIntervalSeconds = intervals.quoteSeconds;
    state.intradayIntervalSeconds = intervals.intradaySeconds;
    await this.publishQuoteInterval();

    const change: TrackingChange = {
      added,
      removed,
      dailyOnlyAdded,
      dailyOnlyRemoved,
      historyOnlyAdded,
      historyOnlyRemoved,
      intervalsChanged,
    };
    const changed =
      added.length > 0 ||
      removed.length > 0 ||
      dailyOnlyAdded.length > 0 ||
      dailyOnlyRemoved.length > 0 ||
      historyOnlyAdded.length > 0 ||
      historyOnlyRemoved.length > 0 ||
      intervalsChanged ||
      flagsChanged > 0;
    if (changed || reason === 'arranque') {
      this.logSummary(reason, change, intervals);
    } else {
      this.logger.debug(`Seguimiento sin cambios (${reason})`);
    }
    return change;
  }

  /**
   * Pares de divisas que hay que cargar solo con vela diaria: los de `fxPairsFor` (según las divisas
   * de los instrumentos con operaciones) que no se siguen ya del todo y que existen como
   * instrumentos activos del catálogo. Los que faltan en el catálogo se avisan (sin conversión no se
   * pueden valorar las posiciones en otra divisa).
   */
  private async findDailyOnlyPairs(
    tracked: readonly string[],
    warnings: string[],
  ): Promise<string[]> {
    const currencies = await this.portfolio.listTransactionCurrencies();
    const pairs = fxPairsFor(currencies).filter((pair) => !tracked.includes(pair));
    const catalogued = new Set(
      (await this.instruments.listActiveBySymbols(pairs)).map((instrument) => instrument.symbol),
    );
    const missing = pairs.filter((pair) => !catalogued.has(pair));
    if (missing.length > 0) {
      warnings.push(
        `Hacen falta los pares ${missing.join(', ')} para convertir el portafolio, pero no están ` +
          'en el catálogo: sus posiciones en otras divisas quedarán sin conversión',
      );
    }
    return pairs.filter((pair) => catalogued.has(pair));
  }

  /**
   * Instrumentos activos con alguna operación de los que solo hay que cargar el histórico diario: los
   * que no se siguen del todo ni son un par solo diario. Con `twelvedata` los ETF irlandeses se
   * descartan con aviso (no los sirve), como en `withSources`.
   */
  private async findHistoryOnly(
    tracked: readonly string[],
    dailyOnly: readonly string[],
    warnings: string[],
  ): Promise<string[]> {
    const historyOnly: string[] = [];
    for (const symbol of await this.portfolio.listTransactionSymbols()) {
      if (tracked.includes(symbol) || dailyOnly.includes(symbol) || historyOnly.includes(symbol)) {
        continue;
      }
      if (this.config.marketDataProvider === 'twelvedata' && isIrishListed(symbol)) {
        warnings.push(
          `${symbol} (operaciones pasadas) es un ETF irlandés y MARKET_DATA_PROVIDER=twelvedata no ` +
            'los sirve: no se carga su histórico (usa MARKET_DATA_PROVIDER=live con ' +
            'ALPHA_VANTAGE_API_KEY)',
        );
        continue;
      }
      historyOnly.push(symbol);
    }
    return historyOnly;
  }

  /** Intervalos según el proveedor: con el mock, los de la configuración; con uno real, los del presupuesto. */
  private chooseIntervals(symbols: readonly string[], dailyOnly: readonly string[]) {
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
      dailyOnlySymbols: dailyOnly,
      minQuoteSeconds: config.quotePollIntervalSeconds,
      minIntradaySeconds: config.intradaySyncIntervalSeconds,
      ...readCreditLimits(this.env),
    });
  }

  /**
   * Carga el histórico de los seguidos, los pares y los instrumentos con operaciones pasadas que son
   * nuevos (`backfill` solo carga lo que falta) y, si hay seguidos nuevos, también su cotización. Los
   * pares solo diarios y las posiciones cerradas no tienen cotización.
   */
  private async enqueueForNew(added: readonly string[]): Promise<void> {
    await this.queue.add(JOB_NAMES.backfill);
    const irish = added.filter(isIrishListed);
    if (irish.length > 0) {
      // Los irlandeses no entran en `quotes-poll`: su cotización viene de `daily-sync`. Solo los nuevos:
      // pedir los demás gastaría peticiones de las 25 diarias de Alpha Vantage.
      await this.queue.add(JOB_NAMES.dailySync, { scope: 'irish', symbols: irish });
    }
    if (added.length > 0) await this.queue.add(JOB_NAMES.quotesPoll, { staleOnly: true });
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
    change: TrackingChange,
    intervals: ReturnType<TrackingService['chooseIntervals']>,
  ): void {
    const { config, state } = this;
    const diff = [
      ...change.added.map((symbol) => `+${symbol}`),
      ...change.removed.map((symbol) => `-${symbol}`),
    ];
    const dailyDiff = [
      ...change.dailyOnlyAdded.map((symbol) => `+${symbol}`),
      ...change.dailyOnlyRemoved.map((symbol) => `-${symbol}`),
    ];
    const historyDiff = [
      ...change.historyOnlyAdded.map((symbol) => `+${symbol}`),
      ...change.historyOnlyRemoved.map((symbol) => `-${symbol}`),
    ];
    const irish = state.symbols.filter(isIrishListed).length;
    const dailyOnlyText =
      state.dailyOnly.length === 0 && dailyDiff.length === 0
        ? ''
        : `; pares de divisas solo con vela diaria: ${state.dailyOnly.join(', ') || 'ninguno'}` +
          (dailyDiff.length > 0 ? ` (${dailyDiff.join(' ')})` : '');
    const historyOnlyText =
      state.historyOnly.length === 0 && historyDiff.length === 0
        ? ''
        : `; histórico diario de operaciones pasadas (una sola carga): ` +
          `${state.historyOnly.join(', ') || 'ninguno'}` +
          (historyDiff.length > 0 ? ` (${historyDiff.join(' ')})` : '');
    this.logger.log(
      `Seguimiento (${reason}): ${counted(state.symbols.length, 'símbolo seguido', 'símbolos seguidos')}` +
        ` (${counted(state.favorites.length, 'favorito', 'favoritos')}, ` +
        `${counted(state.positions.length, 'posición abierta', 'posiciones abiertas')}, ` +
        `${state.alerts.length} con alerta activa, ` +
        `${counted(irish, 'ETF irlandés', 'ETF irlandeses')})` +
        (diff.length > 0 ? `; cambios: ${diff.join(' ')}` : '') +
        dailyOnlyText +
        historyOnlyText +
        `; cotizaciones cada ${state.quoteIntervalSeconds} s e intradía cada ` +
        `${state.intradayIntervalSeconds} s`,
    );
    if (config.marketDataProvider === 'mock' || !intervals.estimate) return;

    const { estimate, budget, fits } = intervals;
    this.logger.log(
      `Gasto estimado de Twelve Data: ${estimate.total} de ${estimate.limit} créditos al día ` +
        `(tope del 90 %: ${Math.floor(budget)}; cotizaciones ${estimate.quotes}, intradía ` +
        `${estimate.intraday}, diarias ${estimate.daily}` +
        (state.dailyOnly.length > 0 ? ` (${state.dailyOnly.length} de pares de divisas)` : '') +
        ')',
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
