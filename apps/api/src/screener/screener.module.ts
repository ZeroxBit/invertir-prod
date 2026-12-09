import { Module } from '@nestjs/common';

import { InstrumentsModule } from '../instruments/instruments.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { MySymbolsModule } from '../my-symbols/my-symbols.module';
import { SavedScreensRepository } from './saved-screens.repository';
import { SavedScreensService } from './saved-screens.service';
import { ScreenerController } from './screener.controller';
import { ScreenerRepository } from './screener.repository';
import { ScreenerService } from './screener.service';

/** Filtro de acciones (`GET /screener`) y filtros guardados (`/screener/saved`). */
@Module({
  imports: [InstrumentsModule, MarketDataModule, MySymbolsModule],
  controllers: [ScreenerController],
  providers: [ScreenerService, ScreenerRepository, SavedScreensService, SavedScreensRepository],
})
export class ScreenerModule {}
