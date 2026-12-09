import { Module } from '@nestjs/common';

import { AlertsModule } from './alerts/alerts.module';
import { CalendarModule } from './calendar/calendar.module';
import { ClockModule } from './common/clock';
import { AppConfigModule } from './config/config.module';
import { FavoritesModule } from './favorites/favorites.module';
import { FundamentalsModule } from './fundamentals/fundamentals.module';
import { HealthModule } from './health/health.module';
import { InstrumentsModule } from './instruments/instruments.module';
import { MarketsModule } from './markets/markets.module';
import { NewsModule } from './news/news.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { PrismaModule } from './prisma/prisma.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RedisModule } from './redis/redis.module';
import { ScreenerModule } from './screener/screener.module';
import { TechnicalModule } from './technical/technical.module';

@Module({
  imports: [
    AppConfigModule,
    ClockModule,
    PrismaModule,
    RedisModule,
    HealthModule,
    InstrumentsModule,
    AlertsModule,
    CalendarModule,
    FavoritesModule,
    FundamentalsModule,
    MarketsModule,
    NewsModule,
    NotificationsModule,
    PortfolioModule,
    RealtimeModule,
    ScreenerModule,
    TechnicalModule,
  ],
})
export class AppModule {}
