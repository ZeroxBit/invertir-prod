import { Module } from '@nestjs/common';

import { MarketDataModule } from '../market-data/market-data.module';
import { TrackingModule } from '../tracking/tracking.module';
import { AlertObserverService } from './alert-observer.service';
import { AlertsController } from './alerts.controller';
import { AlertsRepository } from './alerts.repository';
import { AlertsService } from './alerts.service';
import { ParseCreateAlertPipe, ParseUpdateAlertPipe } from './parse-alert-input.pipes';

/** Alertas: crear, listar, pausar, reactivar y borrar. */
@Module({
  imports: [MarketDataModule, TrackingModule],
  controllers: [AlertsController],
  providers: [
    AlertsService,
    AlertsRepository,
    AlertObserverService,
    ParseCreateAlertPipe,
    ParseUpdateAlertPipe,
  ],
})
export class AlertsModule {}
