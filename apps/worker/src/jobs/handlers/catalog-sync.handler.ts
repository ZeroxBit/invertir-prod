import type { MarketDataProvider } from '@invertir/market-data';
import type { Instrument } from '@invertir/shared';

import { CATALOG_MIN_RATIO, JOB_NAMES } from '../../constants';
import type { InstrumentStore } from '../../db/ports';
import { describeError } from '../errors';
import type { EnqueueJob, HandlerContext, JobHandler, JobSummary } from '../types';

/** Dependencias de {@link CatalogSyncHandler}. */
export interface CatalogSyncDeps extends HandlerContext {
  provider: MarketDataProvider;
  instruments: InstrumentStore;
  /** Símbolos seguidos en este momento (configuración ∪ favoritos); cambian sin reiniciar. */
  getTrackedSymbols: () => readonly string[];
  enqueue: EnqueueJob;
  /**
   * Recalcula el seguimiento (`TrackingService.recalculate`). Se llama al terminar: un instrumento
   * que acaba de entrar en el catálogo (un par de divisas, un favorito, una posición) puede pasar a
   * seguirse o a cargarse sin esperar al siguiente recálculo periódico.
   */
  recalculateTracking: () => Promise<unknown>;
}

/**
 * `catalog-sync`: descarga el catálogo del proveedor y lo vuelca en `instruments`.
 *
 * - Upsert masivo (lotes de 1000) con `is_tracked` según la lista de seguidos.
 * - Desactiva (`is_active = false`, nunca borra) los instrumentos que ya no vienen, SOLO si el
 *   catálogo nuevo tiene al menos el 50 % de los activos actuales: protege contra respuestas
 *   parciales del proveedor.
 * - Avisa en el log de los símbolos seguidos que no están en el catálogo.
 * - Al terminar recalcula el seguimiento (el catálogo puede traer instrumentos que faltaban) y encola
 *   `backfill`, que carga el histórico de los seguidos que aún no tengan velas. Si el recálculo
 *   falla solo se registra: el catálogo ya está guardado y el siguiente recálculo periódico (5
 *   minutos) lo reintenta; repetir el job volvería a descargar el catálogo entero.
 */
export class CatalogSyncHandler implements JobHandler {
  constructor(private readonly deps: CatalogSyncDeps) {}

  async run(): Promise<JobSummary> {
    const { provider, instruments, getTrackedSymbols, logger } = this.deps;
    const trackedSymbols = getTrackedSymbols();

    const catalog = uniqueBySymbol(await provider.listInstruments());
    if (catalog.length === 0) {
      // Un catálogo vacío es casi seguro una respuesta defectuosa: se reintenta, no se aplica.
      throw new Error('El proveedor devolvió un catálogo vacío');
    }

    const activeBefore = await instruments.countActive();
    const written = await instruments.upsertCatalog(catalog, new Set(trackedSymbols));
    await instruments.syncTrackedFlags(trackedSymbols);

    const symbols = catalog.map((instrument) => instrument.symbol);
    let detail: string;
    if (catalog.length >= activeBefore * CATALOG_MIN_RATIO) {
      const deactivated = await instruments.deactivateMissing(symbols);
      detail = `${deactivated} desactivados`;
    } else {
      detail = 'sin desactivar nada';
      logger.warn(
        `catalog-sync: el catálogo nuevo (${catalog.length} instrumentos) tiene menos de la mitad de ` +
          `los ${activeBefore} activos actuales; parece una respuesta parcial, así que no se ` +
          'desactiva ningún instrumento',
      );
    }

    const inCatalog = new Set(symbols);
    const missing = trackedSymbols.filter((symbol) => !inCatalog.has(symbol));
    if (missing.length > 0) {
      logger.warn(
        `catalog-sync: ${missing.length} símbolo(s) seguidos no están en el catálogo y no se ` +
          `sincronizarán: ${missing.join(', ')}`,
      );
    }

    try {
      await this.deps.recalculateTracking();
    } catch (error) {
      logger.warn(
        `catalog-sync: no se pudo recalcular el seguimiento (se reintenta en el próximo recálculo): ${describeError(error)}`,
      );
    }
    await this.deps.enqueue(JOB_NAMES.backfill);
    return { symbols: catalog.length, rows: written, failures: 0, detail };
  }
}

function uniqueBySymbol(instruments: readonly Instrument[]): Instrument[] {
  const seen = new Set<string>();
  const unique: Instrument[] = [];
  for (const instrument of instruments) {
    if (seen.has(instrument.symbol)) continue;
    seen.add(instrument.symbol);
    unique.push(instrument);
  }
  return unique;
}
