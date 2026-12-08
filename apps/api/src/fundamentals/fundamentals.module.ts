import { Module } from '@nestjs/common';

import { MarketDataModule } from '../market-data/market-data.module';
import { FundamentalsController } from './fundamentals.controller';
import { FundamentalsRedisService } from './fundamentals-redis.service';
import { FundamentalsRepository } from './fundamentals.repository';
import { FundamentalsService } from './fundamentals.service';

/** Fundamentales de las acciones (estados, ratios, resultados y recomendaciones) bajo demanda. */
@Module({
  imports: [MarketDataModule],
  controllers: [FundamentalsController],
  providers: [FundamentalsService, FundamentalsRepository, FundamentalsRedisService],
})
export class FundamentalsModule {}
