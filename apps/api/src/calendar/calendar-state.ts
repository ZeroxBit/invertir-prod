import type { EarningsCalendarResponse, EarningsCalendarState } from '@invertir/shared';

import { formatDateOnly } from '../common/dates';
import type { CalendarSyncRow } from './calendar.types';

/**
 * Estado de la descarga del calendario a partir de la fila de `earnings_calendar_sync`. Sin fila:
 * `pending`. `message` solo en `error` y `unavailable` (el contrato lo reserva para ellos);
 * `updatedAt` es la última descarga COMPLETA (`fetched_at`, no el `updated_at` de la fila) y
 * `refreshing` es `true` mientras el worker descarga (`loading`).
 */
export function summarizeCalendarState(row: CalendarSyncRow | null): EarningsCalendarState {
  if (row === null) return { status: 'pending', message: null, updatedAt: null, refreshing: false };
  return {
    status: row.status,
    message: row.status === 'error' || row.status === 'unavailable' ? row.message : null,
    updatedAt: row.fetchedAt === null ? null : row.fetchedAt.toISOString(),
    refreshing: row.status === 'loading',
  };
}

/** Los días para los que hay datos descargados (`null` si todavía no hay ninguno o no hay fila). */
export function coverageOf(row: CalendarSyncRow | null): EarningsCalendarResponse['coverage'] {
  return {
    from: row?.coveredFrom == null ? null : formatDateOnly(row.coveredFrom),
    to: row?.coveredTo == null ? null : formatDateOnly(row.coveredTo),
  };
}
