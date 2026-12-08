import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import type { NotificationsResponse } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { MarkReadDto } from './dto/mark-read.dto';
import { NotificationsQueryDto } from './dto/notifications-query.dto';
import { NotificationsService } from './notifications.service';

/** Avisos de alertas disparadas (la campana de la cabecera), sin usuario. */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @CacheControl('no-store')
  list(@Query() query: NotificationsQueryDto): Promise<NotificationsResponse> {
    return this.notifications.list(query);
  }

  /** 200 con el nuevo contador de no leídos. Sin `ids` marca todos. */
  @Post('read')
  @HttpCode(200)
  @CacheControl('no-store')
  read(@Body() body: MarkReadDto): Promise<{ unreadCount: number }> {
    return this.notifications.markRead(body.ids);
  }
}
