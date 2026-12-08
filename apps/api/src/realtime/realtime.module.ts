import { Module } from '@nestjs/common';

import { NotificationFeedService } from './notification-feed.service';
import { QuoteFeedService } from './quote-feed.service';
import { RealtimeGateway } from './realtime.gateway';

/** Cotizaciones y avisos de alertas en tiempo real por WebSocket (Socket.IO) a partir del pub/sub de Redis. */
@Module({
  providers: [RealtimeGateway, QuoteFeedService, NotificationFeedService],
})
export class RealtimeModule {}
