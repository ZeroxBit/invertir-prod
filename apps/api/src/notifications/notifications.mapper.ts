import type { AlertNotificationData, NotificationItem } from '@invertir/shared';

import type { NotificationRecord } from './notifications.types';

/**
 * Un aviso tal como lo devuelve la API. `data` es la instantánea del disparo que guardó el worker
 * (`AlertNotificationData`): la BD la escribe nuestro propio código, así que se devuelve tal cual.
 */
export function toNotificationItem(record: NotificationRecord): NotificationItem {
  return {
    id: record.id,
    alertId: record.alertId,
    data: record.data as unknown as AlertNotificationData,
    simulated: record.simulated,
    createdAt: record.createdAt.toISOString(),
    readAt: record.readAt === null ? null : record.readAt.toISOString(),
  };
}
