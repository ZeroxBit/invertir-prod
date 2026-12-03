import { isIrishListed } from '@invertir/market-data';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import type { WorkerConfig } from '../config/env.schema';
import { buildStartupSummary } from '../config/summary';
import {
  CATALOG_STALE_MS,
  CLOCK,
  INSTRUMENT_STORE,
  JOB_NAMES,
  JOB_QUEUE_PORT,
  QUOTE_STORE,
  TRACKING_STATE,
  WORKER_CONFIG,
} from '../constants';
import type { InstrumentStore, QuoteStore } from '../db/ports';
import { startOfUtcDay } from '../market/market-hours';
import type { TrackingState } from '../tracking/tracking-state';
import { TrackingService } from '../tracking/tracking.service';
import type { JobQueuePort } from './queue-port';
import { buildSchedulers } from './schedule';
import type { JobLogger } from './types';

/**
 * Arranque de los jobs: registra los periódicos y encola los que hay que ejecutar ya.
 *
 * Los de arranque se encolan en este orden, y la cola es FIFO con concurrencia 1:
 *
 * 1. `catalog-sync`, si `instruments` está vacía o el catálogo tiene más de 24 h (`max(updated_at)`).
 * 2. `backfill`, siempre (carga el histórico de los seguidos que aún no tengan velas).
 * 3. `daily-sync` de ETF irlandeses, si alguno no tiene cotización de hoy (UTC). Va después de
 *    `backfill` para que este cargue el histórico completo antes de que `daily-sync` guarde solo
 *    las últimas 10 velas.
 * 4. `quotes-poll` puntual (`staleOnly`), siempre el último: cuando termina la secuencia de arranque
 *    (catálogo e histórico) pide las cotizaciones de los símbolos con el mercado abierto que no
 *    tengan ninguna o la tengan más vieja que `QUOTE_POLL_INTERVAL_SECONDS`. Sin él, el primer
 *    sondeo por intervalo corre al registrar el scheduler, antes de que existan los instrumentos, y
 *    el siguiente tarda un intervalo entero (15 minutos con un proveedor real).
 */
@Injectable()
export class JobsStartup implements OnApplicationBootstrap {
  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(JOB_QUEUE_PORT) private readonly queue: JobQueuePort,
    @Inject(INSTRUMENT_STORE) private readonly instruments: InstrumentStore,
    @Inject(QUOTE_STORE) private readonly quotes: QuoteStore,
    @Inject(CLOCK) private readonly now: () => Date,
    @Inject(TRACKING_STATE) private readonly state: TrackingState,
    private readonly tracking: TrackingService,
  ) {}

  private readonly logger: JobLogger = new Logger('Arranque');

  onApplicationBootstrap(): Promise<void> {
    return this.run();
  }

  /** Registra los jobs periódicos y encola los de arranque. */
  async run(): Promise<void> {
    // Primero el seguimiento (configuración ∪ favoritos, `is_tracked` e intervalos del presupuesto):
    // los schedulers y los jobs de arranque se basan en él. Los schedulers los registra este arranque
    // y los jobs también, así que el recálculo no encola ni reprograma nada.
    await this.tracking.recalculate('arranque', { enqueue: false, reschedule: false });
    this.logConfiguration();
    await this.registerSchedulers();
    await this.enqueueStartupJobs();
  }

  private logConfiguration(): void {
    const summary = buildStartupSummary(this.config, process.env, this.state);
    for (const line of summary.lines) this.logger.log(line);
    for (const warning of summary.warnings) this.logger.warn(warning);
  }

  private async registerSchedulers(): Promise<void> {
    for (const scheduler of buildSchedulers({
      quotePollIntervalSeconds: this.state.quoteIntervalSeconds,
      intradaySyncIntervalSeconds: this.state.intradayIntervalSeconds,
    })) {
      await this.queue.ensureScheduler(scheduler.id, scheduler.repeat, {
        name: scheduler.name,
        ...(scheduler.data ? { data: scheduler.data } : {}),
      });
    }
    this.logger.log(
      `Jobs periódicos registrados: catálogo a las 06:00 UTC, cotizaciones cada ` +
        `${this.state.quoteIntervalSeconds} s, intradía cada ` +
        `${this.state.intradayIntervalSeconds} s, velas diarias a las 22:15 UTC y ETF ` +
        'irlandeses a las 07:00 UTC',
    );
  }

  private async enqueueStartupJobs(): Promise<void> {
    const now = this.now();
    const [total, lastUpdate] = await Promise.all([
      this.instruments.countAll(),
      this.instruments.lastUpdatedAt(),
    ]);
    const catalogStale =
      total === 0 || lastUpdate === null || now.getTime() - lastUpdate.getTime() > CATALOG_STALE_MS;

    if (catalogStale) {
      this.logger.log(
        total === 0
          ? 'La tabla de instrumentos está vacía: se sincroniza el catálogo'
          : 'El catálogo tiene más de 24 h: se sincroniza de nuevo',
      );
      await this.queue.add(JOB_NAMES.catalogSync);
    }
    await this.queue.add(JOB_NAMES.backfill);

    if (this.state.symbols.some(isIrishListed)) {
      const quotedToday = !catalogStale && (await this.irishQuotedToday(now));
      if (!quotedToday) {
        this.logger.log('Los ETF irlandeses no tienen cotización de hoy: se consultan al arrancar');
        await this.queue.add(JOB_NAMES.dailySync, { scope: 'irish' });
      }
    }

    await this.queue.add(JOB_NAMES.quotesPoll, { staleOnly: true });
  }

  /** `true` si todos los ETF irlandeses seguidos tienen una cotización escrita hoy (UTC). */
  private async irishQuotedToday(now: Date): Promise<boolean> {
    const irish = (await this.instruments.listTracked()).filter((instrument) =>
      isIrishListed(instrument.symbol),
    );
    if (irish.length === 0) return true; // nada que consultar
    const writtenAt = await this.quotes.writtenAt(irish.map((instrument) => instrument.id));
    const startOfToday = startOfUtcDay(now).getTime();
    return irish.every((instrument) => {
      const written = writtenAt.get(instrument.id);
      return written !== undefined && written.getTime() >= startOfToday;
    });
  }
}
