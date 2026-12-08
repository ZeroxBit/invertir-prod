import { Module } from '@nestjs/common';

import { MarketDataKindService } from './market-data-kind.service';

/** Origen (simulado o real) de las cotizaciones guardadas; lo comparten la salud y los ratios. */
@Module({
  providers: [MarketDataKindService],
  exports: [MarketDataKindService],
})
export class MarketDataModule {}
