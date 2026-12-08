import { describeError } from '../jobs/errors';
import type { JobLogger } from '../jobs/types';
import type { DataKind, SettingsStore } from './data-kind';

/** Clave de `app_settings` con el tipo de datos (`mock` o `real`) de la última sincronización de catálogo que terminó bien. */
export const CATALOG_KIND_SETTING = 'catalog_data_kind';

/**
 * Con qué tipo de datos se hizo la última sincronización de catálogo que terminó bien.
 *
 * `instruments` no se vacía al cambiar entre datos simulados y reales (`market-data:reset` solo borra
 * velas y cotizaciones), y los 31 instrumentos del mock salen con `updated_at` reciente: sin este
 * registro, el arranque con datos reales daría por fresco el catálogo simulado hasta 24 h. El
 * arranque lo compara con el tipo de datos actual (ver `JobsStartup`).
 */
export interface CatalogKindStore {
  /**
   * Tipo de datos del catálogo guardado; `undefined` si no consta (instalación anterior a este
   * registro) o no se pudo leer: en los dos casos el arranque sincroniza el catálogo una vez.
   */
  lastKind(): Promise<DataKind | undefined>;
  /** Anota que el catálogo se sincronizó bien con este tipo de datos. Nunca lanza. */
  record(kind: DataKind): Promise<void>;
}

/**
 * {@link CatalogKindStore} en `app_settings`, junto a `DATA_KIND_SETTING`: es un dato sobre el
 * contenido de `instruments`, así que vive en la misma base de datos y viaja con ella (una copia de
 * seguridad, o una BD vaciada, no deja un registro que ya no corresponde a las filas, como pasaría
 * con una clave de Redis).
 */
export class SettingsCatalogKindStore implements CatalogKindStore {
  constructor(
    private readonly settings: SettingsStore,
    private readonly logger: Pick<JobLogger, 'warn'>,
  ) {}

  async lastKind(): Promise<DataKind | undefined> {
    try {
      const value = await this.settings.get(CATALOG_KIND_SETTING);
      return value === 'mock' || value === 'real' ? value : undefined;
    } catch (error) {
      this.logger.warn(
        `No se pudo leer con qué tipo de datos se sincronizó el catálogo: ${describeError(error)}`,
      );
      return undefined;
    }
  }

  async record(kind: DataKind): Promise<void> {
    try {
      await this.settings.set(CATALOG_KIND_SETTING, kind);
    } catch (error) {
      this.logger.warn(
        `catalog-sync: no se pudo anotar el tipo de datos del catálogo (se sincronizará al próximo arranque): ${describeError(error)}`,
      );
    }
  }
}
