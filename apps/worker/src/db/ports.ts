import type { DailyClose } from '@invertir/alerts';
import type {
  AlertCondition,
  AlertNotificationData,
  Candle,
  Instrument,
  InstrumentType,
  Quote,
} from '@invertir/shared';

import type { CandleInterval } from './sql';

/** Instrumento seguido (`is_tracked`) y activo. */
export interface TrackedInstrument {
  id: number;
  symbol: string;
  type: InstrumentType;
}

/**
 * Instrumento seguido con lo que ya tiene guardado, para decidir la carga de histórico.
 *
 * Con `dailyOnly` (los pares de divisas que solo sirven para convertir el portafolio) solo hace
 * falta la vela diaria: `has1m` no se mira.
 */
export interface BackfillState extends TrackedInstrument {
  has1d: boolean;
  /** Inicio de la última vela diaria guardada; `null` si no hay ninguna (es lo mismo que `has1d: false`). */
  last1d: Date | null;
  has1m: boolean;
  dailyOnly: boolean;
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
  /** Los instrumentos ACTIVOS de esa lista de símbolos (seguidos o no), en orden de id. */
  listActiveBySymbols(symbols: readonly string[]): Promise<TrackedInstrument[]>;
}

/** Acceso a `candles_1m` y `candles_1d`. */
export interface CandleStore {
  /** Upsert masivo en lotes de 1000. Devuelve las filas escritas. */
  upsert(
    interval: CandleInterval,
    instrumentId: number,
    candles: readonly Candle[],
  ): Promise<number>;
  /**
   * Seguidos y activos con la indicación de si ya tienen velas `1d` y `1m`, más los instrumentos
   * activos de `dailyOnlySymbols` (los pares de divisas solo diarios, que no son `is_tracked`) con
   * `dailyOnly: true`.
   */
  backfillState(dailyOnlySymbols?: readonly string[]): Promise<BackfillState[]>;
  /**
   * Cierres guardados de las velas `1d` de un instrumento cuyo inicio (segundos Unix) está en
   * `times`. Solo aparecen las que existen.
   */
  closesAt(instrumentId: number, times: readonly number[]): Promise<Map<number, number>>;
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

/** Acceso a las tablas del portafolio (solo lectura: las escribe la API). */
export interface PortfolioStore {
  /**
   * Símbolos de los instrumentos ACTIVOS con una posición abierta, calculada con todas sus
   * operaciones (compras, ventas y splits).
   */
  listOpenPositionSymbols(): Promise<string[]>;
  /**
   * Divisa de cotización de cada instrumento con ALGUNA operación (abierto o no), una vez por
   * instrumento (puede haber repetidas entre instrumentos). Sirve para saber qué pares de divisas
   * hacen falta para convertir.
   */
  listTransactionCurrencies(): Promise<string[]>;
  /**
   * Símbolos de los instrumentos ACTIVOS con ALGUNA operación, tengan o no la posición abierta. Sirve
   * para cargar el histórico diario de lo que el usuario ya vendió: sin él, el gráfico del portafolio
   * queda con un hueco en esos meses.
   */
  listTransactionSymbols(): Promise<string[]>;
  /**
   * Fecha (`YYYY-MM-DD` a medianoche UTC) de la última operación de cada instrumento ACTIVO con
   * alguna, por símbolo. Sirve para saber si al histórico diario de una posición cerrada le falta
   * un tramo.
   */
  lastTransactionDates(): Promise<Map<string, Date>>;
}

/** Acceso a la tabla `alerts` para el seguimiento. */
export interface AlertStore {
  /** Símbolos de los instrumentos ACTIVOS que tienen alguna alerta en estado `active`. */
  listActiveAlertSymbols(): Promise<string[]>;
}

/** Una alerta `active` tal como la lee el evaluador, con lo que hace falta para valorarla y avisar. */
export interface ActiveAlert {
  id: number;
  instrumentId: number;
  /** Condición reconstruida desde las columnas (umbral como texto decimal). */
  condition: AlertCondition;
  /** `false` si espera a que la condición deje de cumplirse. */
  armed: boolean;
  /** Solo `change_percent` sin armar: se rearma en una sesión posterior (`YYYY-MM-DD`). */
  armedAfterSession: string | null;
  /** Cotización más reciente ya evaluada (el momento de la cotización), o `null` si nunca. */
  lastEvaluatedAt: Date | null;
  /**
   * `updated_at` en el momento de leerla. Lo cambia la API en cada edición (pausar, reactivar, cambiar
   * la condición o la nota), así que una escritura condicionada a él detecta que el usuario la tocó.
   */
  version: Date;
  /** Instrumento de la alerta. */
  instrument: { symbol: string; name: string; currency: string; type: InstrumentType };
}

/** Lo que se guarda tras evaluar una alerta que NO se dispara. */
export interface AlertEvaluationRecord {
  /** Valor observado de la condición. */
  value: number;
  /** Momento de la cotización evaluada. */
  at: Date;
  armed: boolean;
  armedAfterSession: string | null;
}

/** Lo que se guarda al disparar una alerta: el nuevo estado y el aviso. */
export interface AlertTrigger extends AlertEvaluationRecord {
  /** Momento del disparo (el del reloj del worker). */
  now: Date;
  /** `true` si los datos son del mock. */
  simulated: boolean;
  /** Instantánea del disparo (el `data` del aviso). */
  data: AlertNotificationData;
}

/** Aviso recién guardado. */
export interface StoredNotification {
  id: number;
  createdAt: Date;
}

/** Acceso a `alerts`, `candles_1d` y `notifications` para el evaluador. */
export interface AlertEvaluationStore {
  /** Alertas en estado `active` de esos instrumentos, por `id`. */
  listActive(instrumentIds: readonly number[]): Promise<ActiveAlert[]>;
  /** Los últimos `limit` cierres diarios guardados de un instrumento, en orden ascendente de fecha. */
  dailyCloses(instrumentId: number, limit: number): Promise<DailyClose[]>;
  /**
   * Guarda lo observado (`last_value`, `last_evaluated_at`) y el armado de una alerta que sigue activa.
   * Es CONDICIONAL: solo escribe si la alerta sigue `active`, sin cambios desde que se leyó y sin una
   * evaluación igual o más reciente. Devuelve `false` si no escribió.
   */
  recordEvaluation(alert: ActiveAlert, record: AlertEvaluationRecord): Promise<boolean>;
  /**
   * Dispara la alerta: en UNA transacción pasa a `triggered` (con `triggered_at` y `triggered_value`)
   * y guarda el aviso. Con la misma condición que {@link recordEvaluation}, más que siga armada como
   * se leyó. Devuelve el aviso, o `null` si no se disparó (otro evaluador se adelantó, o el usuario la
   * pausó, editó o borró entretanto).
   */
  trigger(alert: ActiveAlert, trigger: AlertTrigger): Promise<StoredNotification | null>;
}
