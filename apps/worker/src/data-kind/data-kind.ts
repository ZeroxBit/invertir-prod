import type { ProviderChoice } from '../config/tracked-symbols';
import type { JobLogger } from '../jobs/types';

/** Clave de `app_settings` donde se guarda qué tipo de datos de mercado contiene la BD. */
export const DATA_KIND_SETTING = 'market_data_kind';

/**
 * Tipo de datos de mercado de la BD: `mock` (sintéticos) o `real` (de Twelve Data y Alpha Vantage;
 * `twelvedata` y `live` cuentan los dos como `real`, porque son datos reales del mismo origen).
 */
export type DataKind = 'mock' | 'real';

export function dataKindOf(provider: ProviderChoice): DataKind {
  return provider === 'mock' ? 'mock' : 'real';
}

function parseDataKind(value: string | undefined): DataKind | undefined {
  return value === 'mock' || value === 'real' ? value : undefined;
}

const KIND_LABEL: Readonly<Record<DataKind, string>> = {
  mock: 'SIMULADOS (mock)',
  real: 'REALES (Twelve Data / Alpha Vantage)',
};

/** Nombre legible de un tipo de datos, para los mensajes. */
export function describeDataKind(kind: DataKind): string {
  return KIND_LABEL[kind];
}

/** Comando exacto para limpiar la BD y pasar al tipo de datos de un proveedor. */
export function resetCommand(provider: ProviderChoice): string {
  return `MARKET_DATA_PROVIDER=${provider} pnpm --filter @invertir/worker market-data:reset`;
}

/** Ajustes clave-valor de la BD (`app_settings`). */
export interface SettingsStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

/** Filas de las tablas de historial de mercado. */
export interface MarketDataCounts {
  candles1m: number;
  candles1d: number;
  quotesLatest: number;
}

/** Operaciones de administración sobre el historial de mercado. */
export interface MarketDataAdmin {
  /** `true` si hay alguna vela (de 1 minuto o diaria). */
  hasCandles(): Promise<boolean>;
  counts(): Promise<MarketDataCounts>;
  /** Vacía `candles_1m`, `candles_1d` y `quotes_latest`. NO toca `instruments` ni `app_settings`. */
  truncate(): Promise<void>;
}

/**
 * La BD tiene un tipo de datos y el worker se arrancó con el otro. Su mensaje (en español) dice qué
 * datos tiene la BD, qué proveedor se pidió y el comando exacto para limpiar.
 */
export class DataKindMismatchError extends Error {
  constructor(
    readonly stored: DataKind,
    readonly provider: ProviderChoice,
  ) {
    const requested = dataKindOf(provider);
    super(
      `No se arranca el worker: la base de datos contiene datos de mercado ${describeDataKind(stored)} ` +
        `y MARKET_DATA_PROVIDER=${provider} pide datos ${describeDataKind(requested)}. ` +
        'Mezclarlos dejaría los gráficos con velas simuladas y reales seguidas.\n' +
        'Para cambiar de tipo de datos hay que borrar las velas y cotizaciones guardadas (los ' +
        'instrumentos se conservan y se resincronizan solos). Hazlo con:\n' +
        `  ${resetCommand(provider)}\n` +
        `Para conservar los datos actuales, arranca con MARKET_DATA_PROVIDER=${stored === 'mock' ? 'mock' : 'twelvedata o live'}.`,
    );
    this.name = 'DataKindMismatchError';
  }
}

/** Dependencias de {@link ensureDataKind}. */
export interface EnsureDataKindDeps {
  settings: SettingsStore;
  admin: Pick<MarketDataAdmin, 'hasCandles'>;
  /** Proveedor con el que se arranca el worker (`MARKET_DATA_PROVIDER`). */
  provider: ProviderChoice;
  logger: Pick<JobLogger, 'log' | 'warn'>;
}

/**
 * Guarda contra mezclar datos de proveedores distintos en la misma BD. Va ANTES de que el worker
 * haga ninguna llamada al proveedor.
 *
 * - Sin valor registrado (BD nueva o anterior a esta comprobación): si ya hay velas, se asume
 *   `mock` (así eran todos los datos hasta ahora), se registra y se avisa; si no hay datos, se
 *   registra el tipo actual.
 * - Valor igual al actual: sigue normal.
 * - Valor distinto: lanza {@link DataKindMismatchError}.
 *
 * @returns El tipo de datos de la BD.
 */
export async function ensureDataKind(deps: EnsureDataKindDeps): Promise<DataKind> {
  const { settings, admin, provider, logger } = deps;
  const requested = dataKindOf(provider);

  const raw = await settings.get(DATA_KIND_SETTING);
  let stored = parseDataKind(raw);
  if (raw !== undefined && stored === undefined) {
    logger.warn(`El ajuste ${DATA_KIND_SETTING} tiene un valor desconocido y se vuelve a calcular`);
  }

  if (stored === undefined) {
    if (await admin.hasCandles()) {
      stored = 'mock';
      await settings.set(DATA_KIND_SETTING, stored);
      logger.warn(
        'La base de datos ya tiene velas pero no registra de qué tipo son (es anterior a esta ' +
          'comprobación): se asumen datos simulados (mock) y se registra así. Si en realidad son ' +
          `reales, límpiala con: ${resetCommand(provider)}`,
      );
    } else {
      stored = requested;
      await settings.set(DATA_KIND_SETTING, stored);
      logger.log(
        `Base de datos sin datos de mercado: se registra el tipo ${describeDataKind(stored)}`,
      );
    }
  }

  if (stored !== requested) throw new DataKindMismatchError(stored, provider);
  return stored;
}
