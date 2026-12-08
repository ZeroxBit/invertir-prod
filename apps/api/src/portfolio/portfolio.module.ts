import { Module } from '@nestjs/common';

import { MarketDataModule } from '../market-data/market-data.module';
import { ParseTransactionInputPipe } from './parse-transaction-input.pipe';
import { TrackingModule } from '../tracking/tracking.module';
import { PortfolioController } from './portfolio.controller';
import { PortfolioRepository } from './portfolio.repository';
import { PortfolioService } from './portfolio.service';
import { TransactionsController } from './transactions.controller';
import { TransactionsRepository } from './transactions.repository';
import { TransactionsService } from './transactions.service';

/** Portafolio: operaciones (compras, ventas, dividendos y splits) y, a partir de ellas, posiciones. */
@Module({
  imports: [MarketDataModule, TrackingModule],
  controllers: [PortfolioController, TransactionsController],
  providers: [
    PortfolioService,
    PortfolioRepository,
    TransactionsService,
    TransactionsRepository,
    ParseTransactionInputPipe,
  ],
})
export class PortfolioModule {}
