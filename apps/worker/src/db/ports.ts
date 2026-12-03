import type { Candle, Instrument, InstrumentType, Quote } from '@invertir/shared';

import type { CandleInterval } from './sql';

/** Instrumento seguido (`is_tracked`) y activo. */
export interface TrackedInstrument {
  id: number;
  symbol: string;
  type: InstrumentType;
}

/** Instrumento seguido con lo que ya tiene guardado, para decidir la carga de histórico. */
export interface BackfillState extends TrackedInstrument {
  has1d: boolean;
  has1m: boolean;
}

/** Acceso a la tabla `instruments`. */
export interface InstrumentStore {
  /** Instrumentos totales, activos o no. */
  countAll(): Promise<number>;
  /** Instrumentos activos. */
  countActive(): Promise<number>;
  /** Máximo de `updated_at`: cuándo se sincronizó el catálogo por última vez. */
  lastUpdatedAt(): Promise<Date | null>;
  /** Upsert masivo en lotes de 1000. Devuelve las filas escritas. */
  upsertCatalog(instruments: readonly Instrument[], tracked: ReadonlySet<string>): Promise<number>;
  /** Pone `is_tracked` según la lista. Devuelve las filas cambiadas. */
  syncTrackedFlags(tracked: readonly string[]): Promise<number>;
  /** Pone `is_active = false` a los activos que no estén en la lista. Devuelve las filas cambiadas. */
  deactivateMissing(keep: readonly string[]): Promise<number>;
  /** Seguidos y activos. */
  listTracked(): Promise<TrackedInstrument[]>;
}

/** Acceso a `candles_1m` y `candles_1d`. */
export interface CandleStore {
  /** Upsert masivo en lotes de 1000. Devuelve las filas escritas. */
  upsert(
    interval: CandleInterval,
    instrumentId: number,
    candles: readonly Candle[],
  ): Promise<number>;
  /** Seguidos y activos con la indicación de si ya tienen velas `1d` y `1m`. */
  backfillState(): Promise<BackfillState[]>;
  /** Inicio de la última vela de cada instrumento (los que no tengan velas no aparecen). */
  lastTimes(interval: CandleInterval, instrumentIds: readonly number[]): Promise<Map<number, Date>>;
}

/** Acceso a `quotes_latest`. */
export interface QuoteStore {
  /** Upsert masivo en lotes de 1000. Devuelve las filas escritas. */
  upsertMany(
    quotes: readonly Quote[],
    idBySymbol: ReadonlyMap<string, number>,
    now: Date,
  ): Promise<number>;
  /** Cuándo se escribió (`updated_at`) la cotización de cada instrumento. */
  writtenAt(instrumentIds: readonly number[]): Promise<Map<number, Date>>;
}

/** Acceso a la tabla `favorites` (solo lectura: la escribe la API). */
export interface FavoriteStore {
  /** Símbolos favoritos de instrumentos activos, en el orden de la portada (`position`). */
  listFavoriteSymbols(): Promise<string[]>;
}
