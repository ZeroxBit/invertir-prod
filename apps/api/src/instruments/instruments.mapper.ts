import type { Instrument, InstrumentDetail, InstrumentSummary, Quote } from '@invertir/shared';

import type { InstrumentRecord, QuoteRecord, SearchRow } from './instruments.types';

/** Resultado de la búsqueda. `micCode` solo se incluye si el instrumento lo tiene. */
export function toInstrumentSummary(row: SearchRow): InstrumentSummary {
  return {
    symbol: row.symbol,
    name: row.name,
    exchange: row.exchange,
    type: row.type,
    currency: row.currency,
    ...(row.micCode !== null && { micCode: row.micCode }),
  };
}

/** Última cotización de un instrumento; `updatedAt` es el momento de la cotización en ISO 8601. */
export function toQuote(symbol: string, row: QuoteRecord): Quote {
  return {
    symbol,
    price: row.price,
    change: row.change,
    changePercent: row.changePercent,
    volume: row.volume,
    previousClose: row.previousClose,
    dayHigh: row.dayHigh,
    dayLow: row.dayLow,
    updatedAt: row.quotedAt.toISOString(),
  };
}

/** Instrumento sin cotización. Los campos opcionales que están a `null` en la BD se omiten. */
export function toInstrument(record: InstrumentRecord): Instrument {
  return {
    symbol: record.symbol,
    name: record.name,
    exchange: record.exchange,
    type: record.type,
    currency: record.currency,
    ...(record.country !== null && { country: record.country }),
    ...(record.sector !== null && { sector: record.sector }),
    ...(record.industry !== null && { industry: record.industry }),
    ...(record.isin !== null && { isin: record.isin }),
    ...(record.micCode !== null && { micCode: record.micCode }),
  };
}

/** Ficha de un instrumento con su última cotización (o `null`) y si tiene velas intradía. */
export function toInstrumentDetail(record: InstrumentRecord, intraday: boolean): InstrumentDetail {
  return {
    ...toInstrument(record),
    quote: record.quoteLatest ? toQuote(record.symbol, record.quoteLatest) : null,
    intraday,
  };
}
