import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  CANDLES_DEFAULT_LIMIT,
  isIntraday,
  type CandlesResponse,
  type InstrumentDetail,
  type Quote,
  type SearchResponse,
} from '@invertir/shared';
import { supportsIntraday } from '@invertir/market-data';

import type { CandlesQueryDto } from './dto/candles-query.dto';
import { SEARCH_DEFAULT_LIMIT, type SearchQueryDto } from './dto/search-query.dto';
import { parseIsoInstant } from './iso-instant';
import { planCandles } from './candle-plan';
import { CLOCK, type Clock } from '../common/clock';
import {
  toInstrumentDetail,
  toInstrumentStats,
  toInstrumentSummary,
  toQuote,
} from './instruments.mapper';
import { InstrumentsRepository, STATS_PERIOD_DAYS } from './instruments.repository';
import type { InstrumentRecord } from './instruments.types';

/** Mensaje del 400 al pedir velas intradía de un instrumento que solo tiene velas diarias. */
export const DAILY_ONLY_ERROR = 'Este instrumento solo tiene velas diarias (1d, 1w, 1M)';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class InstrumentsService {
  constructor(
    private readonly repository: InstrumentsRepository,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  async search(query: SearchQueryDto): Promise<SearchResponse> {
    const rows = await this.repository.search(query.q, query.limit ?? SEARCH_DEFAULT_LIMIT);
    return { results: rows.map(toInstrumentSummary) };
  }

  /** Ficha del instrumento. `symbol` ya viene normalizado y validado (`ParseSymbolPipe`). */
  async getDetail(symbol: string): Promise<InstrumentDetail> {
    const record = await this.requireInstrument(symbol);
    const since = new Date(this.now().getTime() - STATS_PERIOD_DAYS * DAY_MS);
    const stats = toInstrumentStats(await this.repository.findStats(record.id, since));
    return toInstrumentDetail(record, supportsIntraday(record.symbol), stats);
  }

  async getQuote(symbol: string): Promise<Quote> {
    const record = await this.requireInstrument(symbol);
    if (record.quoteLatest === null) {
      throw new NotFoundException(`Todavía no hay cotización de ${record.symbol}`);
    }
    return toQuote(record.symbol, record.quoteLatest);
  }

  async getCandles(symbol: string, query: CandlesQueryDto): Promise<CandlesResponse> {
    const record = await this.requireInstrument(symbol);
    const { interval } = query;
    if (isIntraday(interval) && !supportsIntraday(record.symbol)) {
      throw new BadRequestException(DAILY_ONLY_ERROR);
    }

    const candles = await this.repository.findCandles({
      instrumentId: record.id,
      // Con intradía, las velas diarias incluyen la provisional de la sesión en curso.
      plan: planCandles(interval, record.type, supportsIntraday(record.symbol)),
      from: parseIsoInstant(query.from) ?? undefined,
      to: parseIsoInstant(query.to) ?? undefined,
      limit: query.limit ?? CANDLES_DEFAULT_LIMIT,
    });
    return { symbol: record.symbol, interval, candles };
  }

  private async requireInstrument(symbol: string): Promise<InstrumentRecord> {
    const record = await this.repository.findBySymbol(symbol);
    if (record === null) {
      throw new NotFoundException(`No existe el instrumento ${symbol}`);
    }
    return record;
  }
}
