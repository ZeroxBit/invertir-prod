import { Controller, Get, Param, Query } from '@nestjs/common';
import type {
  EarningsResponse,
  FinancialsResponse,
  FundamentalsOverview,
  RatiosHistoryResponse,
  RecommendationsResponse,
} from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { ParseSymbolPipe } from '../instruments/parse-symbol.pipe';
import { FinancialsQueryDto } from './dto/financials-query.dto';
import { RatiosHistoryQueryDto } from './dto/ratios-history-query.dto';
import { FundamentalsService } from './fundamentals.service';

/**
 * Fundamentales de las acciones. Solo `GET fundamentals` dispara la carga (pide al worker los datos
 * que faltan); el resto solo lee lo que ya hay, y sin datos devuelve listas vacías. Como en el resto
 * de rutas, los símbolos con barra se piden con la barra codificada.
 */
@Controller('instruments')
export class FundamentalsController {
  constructor(private readonly fundamentals: FundamentalsService) {}

  @Get(':symbol/fundamentals')
  @CacheControl('no-store')
  overview(@Param('symbol', ParseSymbolPipe) symbol: string): Promise<FundamentalsOverview> {
    return this.fundamentals.getOverview(symbol);
  }

  @Get(':symbol/financials')
  @CacheControl('public, max-age=300')
  financials(
    @Param('symbol', ParseSymbolPipe) symbol: string,
    @Query() query: FinancialsQueryDto,
  ): Promise<FinancialsResponse> {
    return this.fundamentals.getFinancials(symbol, query.period, query.limit);
  }

  @Get(':symbol/ratios/history')
  @CacheControl('public, max-age=300')
  ratiosHistory(
    @Param('symbol', ParseSymbolPipe) symbol: string,
    @Query() query: RatiosHistoryQueryDto,
  ): Promise<RatiosHistoryResponse> {
    return this.fundamentals.getRatiosHistory(symbol, query.period);
  }

  @Get(':symbol/earnings')
  @CacheControl('public, max-age=300')
  earnings(@Param('symbol', ParseSymbolPipe) symbol: string): Promise<EarningsResponse> {
    return this.fundamentals.getEarnings(symbol);
  }

  @Get(':symbol/recommendations')
  @CacheControl('public, max-age=300')
  recommendations(
    @Param('symbol', ParseSymbolPipe) symbol: string,
  ): Promise<RecommendationsResponse> {
    return this.fundamentals.getRecommendations(symbol);
  }
}
