import { Global, Module } from '@nestjs/common';

import {
  ALERT_STORE,
  CANDLE_STORE,
  FAVORITE_STORE,
  INSTRUMENT_STORE,
  PORTFOLIO_STORE,
  QUOTE_STORE,
} from '../constants';
import { openQuantities } from '../portfolio/open-quantities';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaAlertStore } from './alert.store';
import { PrismaCandleStore } from './candle.store';
import { PrismaFavoriteStore } from './favorite.store';
import { PrismaInstrumentStore } from './instrument.store';
import { PrismaPortfolioStore } from './portfolio.store';
import { PrismaQuoteStore } from './quote.store';

/** Acceso a las tablas de mercado. Los jobs dependen de las interfaces de `ports.ts`, no de Prisma. */
@Global()
@Module({
  providers: [
    PrismaInstrumentStore,
    PrismaCandleStore,
    PrismaQuoteStore,
    PrismaFavoriteStore,
    PrismaAlertStore,
    {
      provide: PORTFOLIO_STORE,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => new PrismaPortfolioStore(prisma, openQuantities),
    },
    { provide: INSTRUMENT_STORE, useExisting: PrismaInstrumentStore },
    { provide: CANDLE_STORE, useExisting: PrismaCandleStore },
    { provide: QUOTE_STORE, useExisting: PrismaQuoteStore },
    { provide: FAVORITE_STORE, useExisting: PrismaFavoriteStore },
    { provide: ALERT_STORE, useExisting: PrismaAlertStore },
  ],
  exports: [
    INSTRUMENT_STORE,
    CANDLE_STORE,
    QUOTE_STORE,
    FAVORITE_STORE,
    ALERT_STORE,
    PORTFOLIO_STORE,
  ],
})
export class DbModule {}
