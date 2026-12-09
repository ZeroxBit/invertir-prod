import { Module } from '@nestjs/common';

import { ClockModule } from './common/clock.module';
import { AppConfigModule } from './config/config.module';
import { DbModule } from './db/db.module';
import { EarningsCalendarModule } from './earnings-calendar/earnings-calendar.module';
import { FundamentalsModule } from './fundamentals/fundamentals.module';
import { HeartbeatModule } from './heartbeat/heartbeat.module';
import { JobsModule } from './jobs/jobs.module';
import { MarketDataModule } from './market-data/market-data.module';
import { NewsModule } from './news/news.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { TrackingStateModule } from './tracking/tracking-state';

@Module({
  imports: [
    ClockModule,
    AppConfigModule,
    PrismaModule,
    DbModule,
    TrackingStateModule,
    RedisModule,
    MarketDataModule,
    HeartbeatModule,
    JobsModule,
    FundamentalsModule,
    NewsModule,
    EarningsCalendarModule,
  ],
})
export class AppModule {}
