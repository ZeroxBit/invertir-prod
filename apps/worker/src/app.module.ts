import { Module } from '@nestjs/common';

import { ClockModule } from './common/clock.module';
import { AppConfigModule } from './config/config.module';
import { DbModule } from './db/db.module';
import { HeartbeatModule } from './heartbeat/heartbeat.module';
import { JobsModule } from './jobs/jobs.module';
import { MarketDataModule } from './market-data/market-data.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    ClockModule,
    AppConfigModule,
    PrismaModule,
    DbModule,
    RedisModule,
    MarketDataModule,
    HeartbeatModule,
    JobsModule,
  ],
})
export class AppModule {}
