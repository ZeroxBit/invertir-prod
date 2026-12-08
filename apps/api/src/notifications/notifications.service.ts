import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { NOTIFICATIONS_DEFAULT_LIMIT, type NotificationsResponse } from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { decodeCursor, encodeCursor } from '../common/cursor';
import type { NotificationsQueryDto } from './dto/notifications-query.dto';
import { toNotificationItem } from './notifications.mapper';
import { NotificationsRepository } from './notifications.repository';

/** Mensaje del 400 con un cursor que no es uno de los que da la API. */
export const INVALID_CURSOR_ERROR = 'cursor no es válido: usa el nextCursor de la página anterior';

/** El cursor de los avisos: el `id` del último aviso de la página. */
interface NotificationCursor {
  i: number;
}

function isNotificationCursor(value: unknown): value is NotificationCursor {
  if (typeof value !== 'object' || value === null) return false;
  const { i } = value as { i?: unknown };
  return typeof i === 'number' && Number.isSafeInteger(i) && i > 0;
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly repository: NotificationsRepository,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /**
   * Una página de avisos, del más reciente al más antiguo, con el total de avisos sin leer (de todas
   * las páginas).
   *
   * @throws {BadRequestException} Si el cursor no es uno de los que da la API.
   */
  async list(query: NotificationsQueryDto): Promise<NotificationsResponse> {
    const limit = query.limit ?? NOTIFICATIONS_DEFAULT_LIMIT;
    const beforeId = this.beforeIdOf(query.cursor);

    const [records, unreadCount] = await Promise.all([
      this.repository.list({ unread: query.unread === true, beforeId, take: limit + 1 }),
      this.repository.countUnread(),
    ]);
    const page = records.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor =
      records.length > limit && last !== undefined ? encodeCursor({ i: last.id }) : null;
    return { items: page.map(toNotificationItem), unreadCount, nextCursor };
  }

  /**
   * Marca como leídos los avisos `ids` (o todos si no se indican) y devuelve cuántos quedan sin
   * leer. Es idempotente: los que ya estaban leídos no cambian.
   */
  async markRead(ids: readonly number[] | undefined): Promise<{ unreadCount: number }> {
    if (ids === undefined || ids.length > 0) {
      await this.repository.markRead(ids, this.now());
    }
    return { unreadCount: await this.repository.countUnread() };
  }

  private beforeIdOf(cursor: string | undefined): number | undefined {
    if (cursor === undefined) return undefined;
    const decoded = decodeCursor(cursor, isNotificationCursor);
    if (decoded === null) throw new BadRequestException(INVALID_CURSOR_ERROR);
    return decoded.i;
  }
}
