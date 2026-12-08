import type { Prisma } from '@prisma/client';

/** Campos de un aviso que lee la API. */
export const NOTIFICATION_SELECT = {
  id: true,
  alertId: true,
  data: true,
  simulated: true,
  createdAt: true,
  readAt: true,
} as const satisfies Prisma.NotificationSelect;

/** Aviso de la BD. */
export type NotificationRecord = Prisma.NotificationGetPayload<{
  select: typeof NOTIFICATION_SELECT;
}>;

/** Filtros de la lista de avisos. */
export interface NotificationFilter {
  /** Solo los no leídos. */
  unread: boolean;
  /** Solo los avisos con `id` MENOR que este (la página siguiente). */
  beforeId?: number;
  /** Número de avisos que se leen (la página más uno, para saber si hay más). */
  take: number;
}
