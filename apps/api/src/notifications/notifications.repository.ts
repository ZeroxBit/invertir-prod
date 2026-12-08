import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import {
  NOTIFICATION_SELECT,
  type NotificationFilter,
  type NotificationRecord,
} from './notifications.types';

/** Acceso a la tabla `notifications`. */
@Injectable()
export class NotificationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Avisos del más reciente al más antiguo (por `id`, que crece con cada aviso). */
  list({ unread, beforeId, take }: NotificationFilter): Promise<NotificationRecord[]> {
    const where: Prisma.NotificationWhereInput = {
      ...(unread && { readAt: null }),
      ...(beforeId !== undefined && { id: { lt: beforeId } }),
    };
    return this.prisma.notification.findMany({
      where,
      orderBy: { id: 'desc' },
      take,
      select: NOTIFICATION_SELECT,
    });
  }

  /** Total de avisos sin leer (de todas las páginas). */
  countUnread(): Promise<number> {
    return this.prisma.notification.count({ where: { readAt: null } });
  }

  /**
   * Marca como leídos los avisos sin leer indicados (o TODOS los sin leer si `ids` es `undefined`).
   * Los que ya estaban leídos conservan su fecha de lectura. Devuelve cuántos cambió.
   */
  async markRead(ids: readonly number[] | undefined, at: Date): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { readAt: null, ...(ids !== undefined && { id: { in: [...ids] } }) },
      data: { readAt: at },
    });
    return result.count;
  }
}
