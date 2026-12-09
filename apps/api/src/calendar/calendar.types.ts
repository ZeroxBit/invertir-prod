import type { CalendarStatus, EarningsHour, InstrumentType } from '@invertir/shared';

/** Una fila del calendario unida con su instrumento (`name` y `type` son `null` si no está en el catálogo). */
export interface CalendarRow {
  symbol: string;
  /** Día de los resultados, `YYYY-MM-DD`. */
  date: string;
  hour: EarningsHour | null;
  fiscalYear: number | null;
  fiscalQuarter: number | null;
  epsEstimate: number | null;
  epsActual: number | null;
  revenueEstimate: number | null;
  revenueActual: number | null;
  name: string | null;
  type: InstrumentType | null;
}

/** La fila única de `earnings_calendar_sync`: el estado de la descarga. */
export interface CalendarSyncRow {
  status: CalendarStatus;
  message: string | null;
  fetchedAt: Date | null;
  coveredFrom: Date | null;
  coveredTo: Date | null;
}
