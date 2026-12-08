import { Module } from '@nestjs/common';

import { MarketDataKindService } from './market-data-kind.service';
import { QuoteReaderService } from './quote-reader.service';
import { QuoteIntervalService } from './quote-interval.service';

/** Datos de mercado compartidos: origen (simulado o real) de las cotizaciones, intervalo de sondeo del worker y lectura de cotizaciones. */
@Module({
  providers: [MarketDataKindService, QuoteIntervalService, QuoteReaderService],
  exports: [MarketDataKindService, QuoteIntervalService, QuoteReaderService],
})
export class MarketDataModule {}
