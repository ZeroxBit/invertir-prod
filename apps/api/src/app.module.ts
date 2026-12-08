import { Module } from '@nestjs/common';

import { ClockModule } from './common/clock';
import { AppConfigModule } from './config/config.module';
import { FavoritesModule } from './favorites/favorites.module';
import { FundamentalsModule } from './fundamentals/fundamentals.module';
import { HealthModule } from './health/health.module';
import { InstrumentsModule } from './instruments/instruments.module';
import { MarketsModule } from './markets/markets.module';
import { PrismaModule } from './prisma/prisma.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RedisModule } from './redis/redis.module';
import { TechnicalModule } from './technical/technical.module';

@Module({
  imports: [
    AppConfigModule,
    ClockModule,
    PrismaModule,
    RedisModule,
    HealthModule,
    InstrumentsModule,
    FavoritesModule,
    FundamentalsModule,
    MarketsModule,
    RealtimeModule,
    TechnicalModule,
  ],
})
export class AppModule {}
