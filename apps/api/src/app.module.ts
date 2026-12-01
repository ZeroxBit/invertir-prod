import { Module } from '@nestjs/common';

import { ClockModule } from './common/clock';
import { AppConfigModule } from './config/config.module';
import { HealthModule } from './health/health.module';
import { InstrumentsModule } from './instruments/instruments.module';
import { MarketsModule } from './markets/markets.module';
import { PrismaModule } from './prisma/prisma.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    AppConfigModule,
    ClockModule,
    PrismaModule,
    RedisModule,
    HealthModule,
    InstrumentsModule,
    MarketsModule,
    RealtimeModule,
  ],
})
export class AppModule {}
