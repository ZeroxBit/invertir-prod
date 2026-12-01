import { Module } from '@nestjs/common';

import { QuoteFeedService } from './quote-feed.service';
import { RealtimeGateway } from './realtime.gateway';

/** Cotizaciones en tiempo real por WebSocket (Socket.IO) a partir del pub/sub de Redis. */
@Module({
  providers: [RealtimeGateway, QuoteFeedService],
})
export class RealtimeModule {}
