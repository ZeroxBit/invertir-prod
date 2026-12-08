import type { NormalizedStatementRow } from '@invertir/fundamentals';
import type {
  CompanyProfile,
  EarningsReport,
  FinancialStatementRow,
  FundamentalsStatus,
  InstrumentType,
  RecommendationTrend,
} from '@invertir/shared';

/** Instrumento de la BD. */
export interface InstrumentRef {
  id: number;
  symbol: string;
  type: InstrumentType;
  isActive: boolean;
}

/** Fila de `fundamentals_status`. */
export interface StatusRow {
  status: FundamentalsStatus;
  message: string | null;
  requestedAt: Date | null;
  secFetchedAt: Date | null;
  finnhubFetchedAt: Date | null;
  lastFiledAt: Date | null;
  updatedAt: Date;
}

/**
 * Hay una solicitud pendiente cuando `requested_at` no es nulo y todavía no hay una carga posterior
 * (`sec_fetched_at` nulo o anterior a `requested_at`). Es la regla que comparten la API y el worker.
 */
export function isPending(
  row: Pick<StatusRow, 'requestedAt' | 'secFetchedAt'> | undefined,
): boolean {
  if (!row?.requestedAt) return false;
  return row.secFetchedAt === null || row.requestedAt.getTime() > row.secFetchedAt.getTime();
}

/** Lo que se guarda tras cargar los estados de la SEC (todo en una transacción). */
export interface SecSaveInput {
  instrumentId: number;
  /** Ejercicios, del más reciente al más antiguo (ya recortados). */
  annual: readonly NormalizedStatementRow[];
  /** Trimestres, del más reciente al más antiguo (ya recortados). */
  quarter: readonly NormalizedStatementRow[];
  /** Perfil de la SEC. */
  profile: CompanyProfile;
  /** Fecha del último informe periódico con datos. */
  lastFiledAt: Date | null;
  now: Date;
}

/** Campos del perfil que aporta Finnhub. */
export type ProfilePatch = Partial<
  Pick<
    CompanyProfile,
    'industry' | 'website' | 'ipoDate' | 'sharesOutstanding' | 'marketCap' | 'beta'
  >
>;

/** Lo que se guarda de Finnhub. */
export interface FinnhubSaveInput {
  instrumentId: number;
  /** Campos del perfil (la web solo se escribe si la SEC no la trae). */
  profile: ProfilePatch;
  /** Resultados ya presentados, alineados con los trimestres de la SEC. */
  earnings: readonly EarningsReport[];
  /**
   * Próximos resultados. `undefined` si no se pudieron consultar (no se toca lo guardado); `null` si
   * Finnhub no tiene fecha prevista (se borra la anterior).
   */
  next: EarningsReport | null | undefined;
  recommendations: readonly RecommendationTrend[];
  /** Si se guarda `finnhub_fetched_at` (al menos una parte de Finnhub respondió). */
  fetched: boolean;
  now: Date;
}

/** Acción seguida o favorita que revisa la comprobación diaria. */
export interface StockToCheck {
  id: number;
  symbol: string;
  status: FundamentalsStatus | null;
  lastFiledAt: Date | null;
  secFetchedAt: Date | null;
}

/** Acceso a las tablas de fundamentales. La BD es la fuente de verdad; Redis solo avisa. */
export interface FundamentalsStore {
  findInstrument(symbol: string): Promise<InstrumentRef | undefined>;
  getStatus(instrumentId: number): Promise<StatusRow | undefined>;
  /** `status = loading` (crea la fila si falta). Solo se llama si no había datos. */
  markLoading(instrumentId: number, now: Date): Promise<void>;
  /**
   * Cierra la carga SIN datos nuevos (`unavailable` o `error`): escribe el estado, el mensaje y
   * `sec_fetched_at = now`.
   */
  finish(
    instrumentId: number,
    result: { status: 'unavailable' | 'error'; message: string; now: Date },
  ): Promise<void>;
  /**
   * Cierra un refresco que no pudo traer datos nuevos de una acción que YA tenía: deja `status`,
   * los datos y `sec_fetched_at` como estaban y pone `requested_at = NULL`, para que deje de contar
   * como solicitud pendiente (si no, la recogida de cada minuto la repetiría en bucle). La API la
   * verá caducada y la volverá a pedir en la siguiente visita.
   */
  keepReady(instrumentId: number, now: Date): Promise<void>;
  /**
   * Guarda en UNA transacción los estados (reemplaza los de la acción), el perfil y deja
   * `status = ready`, `message = null`, `sec_fetched_at = now` y `last_filed_at`.
   */
  saveSec(input: SecSaveInput): Promise<void>;
  /** Trimestres guardados, para alinear los resultados de Finnhub. */
  loadQuarterRows(instrumentId: number): Promise<FinancialStatementRow[]>;
  saveFinnhub(input: FinnhubSaveInput): Promise<void>;
  /** Símbolos con una solicitud pendiente. */
  listPending(): Promise<string[]>;
  /** Símbolos con `status = loading` desde antes de `olderThan`. */
  listStuckLoading(olderThan: Date): Promise<string[]>;
  /** Acciones activas seguidas o favoritas. */
  listStocksToCheck(): Promise<StockToCheck[]>;
}
