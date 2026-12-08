import { Controller, Get, Query } from '@nestjs/common';
import type { PortfolioHistoryResponse, PortfolioResponse } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { PortfolioHistoryQueryDto, PortfolioQueryDto } from './dto/portfolio-query.dto';
import { PortfolioService } from './portfolio.service';

/** Posiciones, ganancias y serie histórica del portafolio, calculadas a partir de las operaciones. */
@Controller('portfolio')
export class PortfolioController {
  constructor(private readonly portfolio: PortfolioService) {}

  @Get()
  @CacheControl('no-store')
  get(@Query() query: PortfolioQueryDto): Promise<PortfolioResponse> {
    return this.portfolio.getPortfolio(query.currency);
  }

  @Get('history')
  @CacheControl('no-store')
  history(@Query() query: PortfolioHistoryQueryDto): Promise<PortfolioHistoryResponse> {
    return this.portfolio.getHistory(query.currency, query.range);
  }
}
