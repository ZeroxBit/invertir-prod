import { Global, Module } from '@nestjs/common';

import { CANDLE_STORE, FAVORITE_STORE, INSTRUMENT_STORE, QUOTE_STORE } from '../constants';
import { PrismaCandleStore } from './candle.store';
import { PrismaFavoriteStore } from './favorite.store';
import { PrismaInstrumentStore } from './instrument.store';
import { PrismaQuoteStore } from './quote.store';

/** Acceso a las tablas de mercado. Los jobs dependen de las interfaces de `ports.ts`, no de Prisma. */
@Global()
@Module({
  providers: [
    PrismaInstrumentStore,
    PrismaCandleStore,
    PrismaQuoteStore,
    PrismaFavoriteStore,
    { provide: INSTRUMENT_STORE, useExisting: PrismaInstrumentStore },
    { provide: CANDLE_STORE, useExisting: PrismaCandleStore },
    { provide: QUOTE_STORE, useExisting: PrismaQuoteStore },
    { provide: FAVORITE_STORE, useExisting: PrismaFavoriteStore },
  ],
  exports: [INSTRUMENT_STORE, CANDLE_STORE, QUOTE_STORE, FAVORITE_STORE],
})
export class DbModule {}
