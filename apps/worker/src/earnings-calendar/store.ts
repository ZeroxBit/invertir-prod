import type { FinnhubCalendarEvent } from '@invertir/fundamentals';
import type { CalendarStatus } from '@invertir/shared';

import type { DayRange } from './days';

/** La fila única de `earnings_calendar_sync`: el estado de la descarga del calendario. */
export interface CalendarSyncRow {
  status: CalendarStatus;
  message: string | null;
  /** Última descarga completa y correcta. */
  fetchedAt: Date | null;
  /** Primer día para el que hay datos (`YYYY-MM-DD`). */
  coveredFrom: string | null;
  /** Último día para el que hay datos (`YYYY-MM-DD`). */
  coveredTo: string | null;
  updatedAt: Date;
}

/** Lo que se guardó de un trozo. */
export interface SaveRangeResult {
  /** Filas escritas. */
  inserted: number;
  /** Eventos que la propia BD descartó por incumplir sus reglas (no debería pasar tras validar). */
  rejected: number;
}

/** Cómo se cierra una descarga que no terminó bien. */
export interface FailedClose {
  status: 'unavailable' | 'error';
  message: string;
  now: Date;
}

/**
 * Acceso a las tablas del calendario de resultados. La BD es la fuente de verdad: la API lee de
 * `earnings_calendar` y del estado.
 */
export interface EarningsCalendarStore {
  /** La fila de estado, o `undefined` si todavía no existe. */
  getSync(): Promise<CalendarSyncRow | undefined>;
  /**
   * `status = loading` (crea la fila si falta), salvo que ya esté en `ready`: entonces sigue en
   * `ready` mientras se descarga y la web no parpadea.
   */
  markLoading(now: Date): Promise<void>;
  /** Filas guardadas con fecha dentro del rango. */
  countInRange(range: DayRange): Promise<number>;
  /**
   * Sustituye lo guardado en las fechas del rango, en UNA transacción: borra las filas con
   * `report_date` dentro del rango e inserta `events` por lotes. Así un cambio de fecha no deja la fila
   * vieja. Una lista vacía BORRA el rango: quien llama decide antes si eso es creíble.
   */
  replaceRange(input: {
    range: DayRange;
    events: readonly FinnhubCalendarEvent[];
  }): Promise<SaveRangeResult>;
  /** Borra las filas con `report_date` anterior a `day`. Devuelve cuántas. */
  deleteBefore(day: string): Promise<number>;
  /**
   * Cierra una descarga completa: `ready`, `message = null`, `fetched_at = now`, `covered_to` = fin de
   * la ventana y `covered_from` = el menor entre el anterior y el inicio de la ventana, sin bajar de
   * `retentionFloor`.
   */
  finishOk(input: { now: Date; window: DayRange; retentionFloor: string }): Promise<void>;
  /** Cierra una descarga fallida (`unavailable` o `error`), conservando `fetched_at` y `covered_*`. */
  closeFailed(close: FailedClose): Promise<void>;
  /** Sin clave de Finnhub: `unavailable` con `message`, sin reescribir si ya está así. */
  markUnavailable(message: string, now: Date): Promise<void>;
  /**
   * Con clave: si quedó `unavailable` con exactamente `message`, vuelve a `pending`. Devuelve cuántas
   * filas cambió (0 o 1).
   */
  restoreUnavailable(message: string, now: Date): Promise<number>;
}
