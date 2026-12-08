import type { AlertItem, AlertStatus } from '@invertir/shared';

import { toInstrumentSummary } from '../instruments/instruments.mapper';
import { conditionFromColumns } from './alert-condition';
import type { AlertRecord } from './alerts.types';

/** Una alerta tal como la devuelve la API. */
export function toAlertItem(record: AlertRecord): AlertItem {
  return {
    id: record.id,
    instrument: toInstrumentSummary(record.instrument),
    condition: conditionFromColumns(record),
    status: record.status,
    armed: record.armed,
    note: record.note,
    lastValue: record.lastValue,
    lastEvaluatedAt: record.lastEvaluatedAt === null ? null : record.lastEvaluatedAt.toISOString(),
    triggeredAt: record.triggeredAt === null ? null : record.triggeredAt.toISOString(),
    triggeredValue: record.triggeredValue,
    createdAt: record.createdAt.toISOString(),
  };
}

/** Grupo de cada estado en el listado: primero las disparadas, luego las activas y al final las pausadas. */
const STATUS_RANK: Record<AlertStatus, number> = { triggered: 0, active: 1, paused: 2 };

/**
 * Ordena las alertas para el listado: disparadas (las más recientes primero, por `triggeredAt`),
 * activas y pausadas (en estas dos, las más recientes primero, por fecha de creación). Con fechas
 * iguales, la de mayor `id` primero. Devuelve una copia.
 */
export function sortAlerts(alerts: readonly AlertRecord[]): AlertRecord[] {
  const time = (record: AlertRecord): number =>
    (record.status === 'triggered'
      ? (record.triggeredAt ?? record.createdAt)
      : record.createdAt
    ).getTime();
  return [...alerts].sort(
    (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || time(b) - time(a) || b.id - a.id,
  );
}
