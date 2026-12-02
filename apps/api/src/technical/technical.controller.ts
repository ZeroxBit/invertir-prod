import { Controller, Get, Param, Query } from '@nestjs/common';
import type { TechnicalAnalysis, TechnicalSummaryResponse } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { ParseSymbolPipe } from '../instruments/parse-symbol.pipe';
import { TechnicalQueryDto } from './dto/technical-query.dto';
import { TechnicalService } from './technical.service';

/**
 * Análisis técnico de un instrumento. Como en el resto de rutas, los símbolos con barra se piden
 * con la barra codificada (`/instruments/EUR%2FUSD/technical`).
 *
 * `technical/summary` debe declararse DESPUÉS de `technical`: son rutas distintas, no se pisan.
 */
@Controller('instruments')
export class TechnicalController {
  constructor(private readonly technical: TechnicalService) {}

  @Get(':symbol/technical')
  @CacheControl('public, max-age=30')
  analysis(
    @Param('symbol', ParseSymbolPipe) symbol: string,
    @Query() query: TechnicalQueryDto,
  ): Promise<TechnicalAnalysis> {
    return this.technical.getAnalysis(symbol, query.interval);
  }

  @Get(':symbol/technical/summary')
  @CacheControl('public, max-age=30')
  summary(@Param('symbol', ParseSymbolPipe) symbol: string): Promise<TechnicalSummaryResponse> {
    return this.technical.getSummary(symbol);
  }
}
