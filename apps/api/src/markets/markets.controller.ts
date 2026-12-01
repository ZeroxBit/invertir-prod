import { Controller, Get } from '@nestjs/common';
import type { MarketOverview } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { MarketsService } from './markets.service';

/** Portada de mercados. */
@Controller('markets')
export class MarketsController {
  constructor(private readonly markets: MarketsService) {}

  @Get('overview')
  @CacheControl('public, max-age=15')
  overview(): Promise<MarketOverview> {
    return this.markets.getOverview();
  }
}
