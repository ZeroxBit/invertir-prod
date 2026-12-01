import { Controller, Get, Param, Query } from '@nestjs/common';
import type { CandlesResponse, InstrumentDetail, Quote, SearchResponse } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { CandlesQueryDto } from './dto/candles-query.dto';
import { SearchQueryDto } from './dto/search-query.dto';
import { InstrumentsService } from './instruments.service';
import { ParseSymbolPipe } from './parse-symbol.pipe';

/**
 * Instrumentos, cotizaciones y velas.
 *
 * `search` va ANTES que `:symbol` para que no se interprete como un símbolo. Los símbolos con
 * barra (`EUR/USD`) se piden con la barra codificada (`/instruments/EUR%2FUSD`).
 */
@Controller('instruments')
export class InstrumentsController {
  constructor(private readonly instruments: InstrumentsService) {}

  @Get('search')
  @CacheControl('public, max-age=300')
  search(@Query() query: SearchQueryDto): Promise<SearchResponse> {
    return this.instruments.search(query);
  }

  @Get(':symbol')
  @CacheControl('no-store')
  detail(@Param('symbol', ParseSymbolPipe) symbol: string): Promise<InstrumentDetail> {
    return this.instruments.getDetail(symbol);
  }

  @Get(':symbol/quote')
  @CacheControl('no-store')
  quote(@Param('symbol', ParseSymbolPipe) symbol: string): Promise<Quote> {
    return this.instruments.getQuote(symbol);
  }

  @Get(':symbol/candles')
  @CacheControl('public, max-age=30')
  candles(
    @Param('symbol', ParseSymbolPipe) symbol: string,
    @Query() query: CandlesQueryDto,
  ): Promise<CandlesResponse> {
    return this.instruments.getCandles(symbol, query);
  }
}
