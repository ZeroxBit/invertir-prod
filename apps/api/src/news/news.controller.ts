import { Controller, Get, Param, Query } from '@nestjs/common';
import type { InstrumentNewsResponse, NewsResponse } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { ParseSymbolPipe } from '../instruments/parse-symbol.pipe';
import { InstrumentNewsQueryDto, NewsQueryDto } from './dto/news-query.dto';
import { NewsService } from './news.service';

/** Noticias generales (de cuatro categorías). Nunca piden nada al worker. */
@Controller('news')
export class NewsController {
  constructor(private readonly news: NewsService) {}

  @Get()
  @CacheControl('no-store')
  list(@Query() query: NewsQueryDto): Promise<NewsResponse> {
    return this.news.list(query);
  }
}

/**
 * Noticias de la ficha de un instrumento. La primera página de las de un valor (acciones, ETF de
 * EE.UU. y ETF irlandeses) pide la descarga al worker si hace falta. Como en el resto de rutas, los
 * símbolos con barra se piden con la barra codificada.
 */
@Controller('instruments')
export class InstrumentNewsController {
  constructor(private readonly news: NewsService) {}

  @Get(':symbol/news')
  @CacheControl('no-store')
  list(
    @Param('symbol', ParseSymbolPipe) symbol: string,
    @Query() query: InstrumentNewsQueryDto,
  ): Promise<InstrumentNewsResponse> {
    return this.news.listForInstrument(symbol, query);
  }
}
