import { Global, Module } from '@nestjs/common';

import { CANDLE_STORE, INSTRUMENT_STORE, QUOTE_STORE } from '../constants';
import { PrismaCandleStore } from './candle.store';
import { PrismaInstrumentStore } from './instrument.store';
import { PrismaQuoteStore } from './quote.store';

/** Acceso a las tablas de mercado. Los jobs dependen de las interfaces de `ports.ts`, no de Prisma. */
@Global()
@Module({
  providers: [
    PrismaInstrumentStore,
    PrismaCandleStore,
    PrismaQuoteStore,
    { provide: INSTRUMENT_STORE, useExisting: PrismaInstrumentStore },
    { provide: CANDLE_STORE, useExisting: PrismaCandleStore },
    { provide: QUOTE_STORE, useExisting: PrismaQuoteStore },
  ],
  exports: [INSTRUMENT_STORE, CANDLE_STORE, QUOTE_STORE],
})
export class DbModule {}
