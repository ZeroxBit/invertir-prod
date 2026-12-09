import { Module } from '@nestjs/common';

import { MarketDataModule } from '../market-data/market-data.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { WorkerHealthService } from './worker-health.service';

@Module({
  imports: [MarketDataModule],
  controllers: [HealthController],
  providers: [HealthService, WorkerHealthService],
})
export class HealthModule {}
