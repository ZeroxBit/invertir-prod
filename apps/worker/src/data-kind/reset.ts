import {
  DATA_KIND_SETTING,
  dataKindOf,
  type DataKind,
  type MarketDataAdmin,
  type MarketDataCounts,
  type SettingsStore,
} from './data-kind';
import type { ProviderChoice } from '../config/tracked-symbols';

/** Patrón de las cotizaciones en Redis (`quoteCacheKey`). */
export const QUOTE_KEY_PATTERN = 'quote:*';

/** Parte de Redis que usa el reset. */
export interface RedisQuoteKeys {
  /** Todas las claves que cumplen el patrón del índice de la conexión (con `SCAN`, sin bloquear). */
  scanKeys(pattern: string): Promise<string[]>;
  /** Borra claves; devuelve cuántas existían. */
  deleteKeys(keys: string[]): Promise<number>;
}

/** Lo que va a borrar el reset, para mostrarlo antes de pedir confirmación. */
export interface ResetPreview {
  counts: MarketDataCounts;
  quoteKeys: number;
  /** Tipo de datos registrado ahora (`undefined` si no hay ninguno). */
  currentKind: DataKind | undefined;
  /** Tipo de datos que quedará registrado. */
  newKind: DataKind;
}

export interface ResetDeps {
  admin: MarketDataAdmin;
  settings: SettingsStore;
  redis: RedisQuoteKeys;
  provider: ProviderChoice;
}

/** Calcula lo que borraría {@link resetMarketData}, sin tocar nada. */
export async function previewReset(deps: ResetDeps): Promise<ResetPreview> {
  const [counts, keys, stored] = await Promise.all([
    deps.admin.counts(),
    deps.redis.scanKeys(QUOTE_KEY_PATTERN),
    deps.settings.get(DATA_KIND_SETTING),
  ]);
  return {
    counts,
    quoteKeys: keys.length,
    currentKind: stored === 'mock' || stored === 'real' ? stored : undefined,
    newKind: dataKindOf(deps.provider),
  };
}

/**
 * Borra el historial de mercado para poder cambiar entre datos simulados y reales:
 *
 * - vacía `candles_1m`, `candles_1d` y `quotes_latest` (NO `instruments`, que se resincroniza solo,
 *   ni `app_settings`);
 * - borra de Redis las claves `quote:*` del índice de la conexión;
 * - registra el tipo de datos según el proveedor.
 */
export async function resetMarketData(deps: ResetDeps): Promise<{ deletedKeys: number }> {
  await deps.admin.truncate();
  const keys = await deps.redis.scanKeys(QUOTE_KEY_PATTERN);
  const deletedKeys = keys.length > 0 ? await deps.redis.deleteKeys(keys) : 0;
  await deps.settings.set(DATA_KIND_SETTING, dataKindOf(deps.provider));
  return { deletedKeys };
}
