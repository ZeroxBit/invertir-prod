import { IRISH_ETFS, isIrishListed, supportsIntraday } from '@invertir/market-data';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import type { WorkerConfig } from '../config/env.schema';
import { buildStartupSummary } from '../config/summary';
import {
  CATALOG_STALE_MS,
  CATALOG_KIND_STORE,
  CLOCK,
  DAILY_SYNC_MARKER,
  INSTRUMENT_STORE,
  JOB_NAMES,
  JOB_QUEUE_PORT,
  QUOTE_STORE,
  TRACKING_STATE,
  WORKER_CONFIG,
} from '../constants';
import type { CatalogKindStore } from '../data-kind/catalog-kind';
import { dataKindOf, describeDataKind } from '../data-kind/data-kind';
import type { InstrumentStore, QuoteStore } from '../db/ports';
import { startOfUtcDay } from '../market/market-hours';
import type { TrackingState } from '../tracking/tracking-state';
import { TrackingService } from '../tracking/tracking.service';
import type { DailySyncMarker } from './daily-sync-marker';
import type { JobQueuePort } from './queue-port';
import { buildSchedulers, DAILY_SYNC_SCHEDULERS, lastScheduledRun } from './schedule';
import type { JobLogger } from './types';

/**
 * Arranque de los jobs: registra los periódicos y encola los que hay que ejecutar ya.
 *
 * Los de arranque se encolan en este orden, y la cola es FIFO con concurrencia 1:
 *
 * 1. `catalog-sync`, si `instruments` está vacía, el catálogo tiene más de 24 h (`max(updated_at)`) o
 *    no consta que su última sincronización terminada bien fuera con el tipo de datos actual (`mock` o
 *    `real`, ver `CatalogKindStore`): `market-data:reset` no toca `instruments`, y el catálogo
 *    simulado (31 filas recién actualizadas) se daría por fresco con datos reales. Sin registro
 *    (instalaciones anteriores) se sincroniza una vez; el catálogo no gasta créditos.
 *    Si el catálogo está al día pero falta en `instruments` algún ETF irlandés seguido (por ejemplo,
 *    uno recién añadido a la lista curada), se crea antes de encolar `backfill`, directamente desde
 *    la lista local y sin red ni créditos (ver `createMissingIrishEtfs`): así el histórico y la
 *    cotización de ese ETF se piden al arrancar, no a las 06:00 UTC de mañana.
 * 2. `backfill`, siempre (carga el histórico de los seguidos que aún no tengan velas).
 * 3. `daily-sync` de mercados, si el último programado (22:15 UTC, el patrón de `DAILY_SYNC_SCHEDULERS`)
 *    ya pasó y no hay marca de que terminara bien desde entonces: el worker estaba apagado a esa hora
 *    y el job se perdió. Se encola UNO aunque se hayan perdido varios (el job siempre pide las últimas
 *    10 velas). Va después de `backfill` para que este cargue el histórico completo antes de que
 *    `daily-sync` guarde solo las últimas 10 velas.
 * 4. `daily-sync` de ETF irlandeses, solo de los que no tienen cotización de hoy (UTC). Aquí no hace
 *    falta la marca: la propia cotización escrita hoy dice si la consulta de las 07:00 UTC ya se hizo,
 *    y lo dice por símbolo (cubre también los ETF recién seguidos). No pide los que ya tienen: cada
 *    uno es una de las 25 peticiones diarias de Alpha Vantage. Respeta el freno de reintentos.
 * 5. `quotes-poll` puntual (`staleOnly`), siempre el último: cuando termina la secuencia de arranque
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
    @Inject(DAILY_SYNC_MARKER) private readonly marker: DailySyncMarker,
    @Inject(CATALOG_KIND_STORE) private readonly catalogKinds: CatalogKindStore,
  ) {}

  private readonly logger: JobLogger = new Logger('Arranque');

  /** Variables de entorno de las que sale la clave de Alpha Vantage (sustituible en los tests). */
  env: Readonly<Record<string, string | undefined>> = process.env;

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
    const [total, lastUpdate, catalogKind] = await Promise.all([
      this.instruments.countAll(),
      this.instruments.lastUpdatedAt(),
      this.catalogKinds.lastKind(),
    ]);
    const currentKind = dataKindOf(this.config.marketDataProvider);
    const empty = total === 0 || lastUpdate === null;
    const tooOld = !empty && now.getTime() - lastUpdate.getTime() > CATALOG_STALE_MS;
    const otherKind = catalogKind !== currentKind;
    const catalogStale = empty || tooOld || otherKind;

    if (catalogStale) {
      const reason = empty
        ? 'La tabla de instrumentos está vacía'
        : tooOld
          ? 'El catálogo tiene más de 24 h'
          : catalogKind === undefined
            ? 'No consta con qué tipo de datos se sincronizó el catálogo'
            : `El catálogo es de datos ${describeDataKind(catalogKind)} y ahora se usan ${describeDataKind(currentKind)}`;
      this.logger.log(`${reason}: se sincroniza el catálogo`);
      await this.queue.add(JOB_NAMES.catalogSync);
    }
    // Con el catálogo recién sincronizado (o a punto de sincronizarse) ya vendrán los irlandeses.
    if (!catalogStale) await this.createMissingIrishEtfs();
    await this.queue.add(JOB_NAMES.backfill);
    await this.recoverMarketsDailySync(now);

    if (this.state.symbols.some(isIrishListed)) {
      await this.enqueueIrishSync(now, catalogStale);
    }

    await this.queue.add(JOB_NAMES.quotesPoll, { staleOnly: true });
  }

  /**
   * Crea en `instruments` los ETF irlandeses seguidos que aún no existen (o están inactivos), con el
   * mismo upsert que `catalog-sync` pero con las entradas de la lista curada (`IRISH_ETFS`): sin red
   * ni créditos. Es lo que permite que un ETF recién añadido a la lista se cargue en este arranque
   * (`backfill` pide su histórico, 1 petición a Alpha Vantage, y `daily-sync` toma su cotización de la
   * serie que el proveedor ya tiene en caché) en lugar de esperar al `catalog-sync` de las 06:00 UTC.
   *
   * Solo si el proveedor sirve los irlandeses: `live` con `ALPHA_VANTAGE_API_KEY`. Con `mock` o
   * `twelvedata`, o `live` sin la clave, no hace nada: no se crea ninguna fila que luego no se pueda
   * cargar, y no hay forma de que se repita en cada arranque (una vez creada, ya no falta). Solo se
   * crean los que faltan: el resto de filas no se tocan. El upsert pone `updated_at` de las filas
   * nuevas a ahora, que es la marca de frescura del catálogo; como solo se llama con el catálogo al día
   * (menos de 24 h), a lo sumo lo da por fresco hasta el `catalog-sync` diario.
   */
  private async createMissingIrishEtfs(): Promise<void> {
    if (!this.providerServesIrishEtfs()) return;
    const wanted = new Set(this.state.symbols.filter(isIrishListed));
    if (wanted.size === 0) return;
    const existing = new Set(
      (await this.instruments.listActiveBySymbols([...wanted])).map((row) => row.symbol),
    );
    const missing = IRISH_ETFS.filter(
      (entry) => wanted.has(entry.instrument.symbol) && !existing.has(entry.instrument.symbol),
    );
    if (missing.length === 0) return;
    await this.instruments.upsertCatalog(
      missing.map((entry) => entry.instrument),
      new Set(this.state.symbols),
    );
    this.logger.log(
      `Faltaban en la BD ${missing.length} ETF irlandés(es) seguidos ` +
        `(${missing.map((entry) => entry.instrument.symbol).join(', ')}): se crean desde la lista ` +
        'local, sin consultar al proveedor',
    );
  }

  /** `true` si el proveedor configurado puede servir los ETF irlandeses (Alpha Vantage con su clave). */
  private providerServesIrishEtfs(): boolean {
    return (
      this.config.marketDataProvider === 'live' &&
      (this.env.ALPHA_VANTAGE_API_KEY?.trim() ?? '') !== ''
    );
  }

  /**
   * Encola `daily-sync` de mercados si se perdió: la hora programada más reciente que ya pasó es
   * posterior a la última vez que terminó bien (o no hay marca, o es de datos de otro tipo).
   *
   * Tras un reinicio sin que corra el job, la marca sigue siendo anterior, así que se vuelve a
   * encolar; pero en cuanto el job termina bien la marca la supera y los reinicios siguientes no
   * encolan nada. El scheduler corre todos los días (también fines de semana), así que si el viernes
   * 22:15 se perdió, el domingo la hora programada más reciente es la del sábado y se recupera una
   * sola vez.
   */
  private async recoverMarketsDailySync(now: Date): Promise<void> {
    const hasMarkets = this.state.symbols.some(supportsIntraday) || this.state.dailyOnly.length > 0;
    if (!hasMarkets) return;
    const scheduled = lastScheduledRun(DAILY_SYNC_SCHEDULERS.markets.repeat, now);
    if (scheduled === undefined) return;
    const done = await this.marker.lastDone('markets', dataKindOf(this.config.marketDataProvider));
    if (done !== undefined && done.getTime() >= scheduled.getTime()) return;
    this.logger.log(
      done === undefined
        ? 'No consta que las velas diarias se hayan sincronizado con estos datos: se sincronizan al arrancar'
        : `Las velas diarias se sincronizaron por última vez el ${done.toISOString()} y se perdió la ` +
            `sincronización programada de ${scheduled.toISOString()}: se recupera al arrancar`,
    );
    await this.queue.add(JOB_NAMES.dailySync, { scope: 'markets' });
  }

  /**
   * Encola la consulta de los ETF irlandeses: solo los que no tienen cotización de hoy (UTC), no todos,
   * porque cada uno cuesta una de las 25 peticiones diarias de Alpha Vantage y la caché de series del
   * proveedor se pierde al reiniciar: pedir los 8 en cada arranque agotaría la cuota en tres. Con el
   * catálogo recién sincronizado no se sabe aún qué instrumentos existen: se piden todos. En los dos
   * casos el job respeta el freno de fallos recientes de cada ETF (ver `DailySyncHandler`); solo la
   * consulta programada de las 07:00 UTC los intenta todos siempre.
   */
  private async enqueueIrishSync(now: Date, catalogStale: boolean): Promise<void> {
    if (catalogStale) {
      this.logger.log('Catálogo recién sincronizado: se consultan los ETF irlandeses al arrancar');
      await this.queue.add(JOB_NAMES.dailySync, { scope: 'irish' });
      return;
    }
    const pending = await this.irishWithoutQuoteToday(now);
    if (pending.length === 0) return;
    this.logger.log(
      `Sin cotización de hoy de ${pending.length} ETF irlandés(es) (${pending.join(', ')}): ` +
        'se consultan al arrancar',
    );
    await this.queue.add(JOB_NAMES.dailySync, { scope: 'irish', symbols: pending });
  }

  /** Los ETF irlandeses seguidos que no tienen una cotización escrita hoy (UTC). */
  private async irishWithoutQuoteToday(now: Date): Promise<string[]> {
    const irish = (await this.instruments.listTracked()).filter((instrument) =>
      isIrishListed(instrument.symbol),
    );
    if (irish.length === 0) return []; // nada que consultar
    const writtenAt = await this.quotes.writtenAt(irish.map((instrument) => instrument.id));
    const startOfToday = startOfUtcDay(now).getTime();
    return irish
      .filter((instrument) => {
        const written = writtenAt.get(instrument.id);
        return written === undefined || written.getTime() < startOfToday;
      })
      .map((instrument) => instrument.symbol);
  }
}
