import { Inject, Injectable } from '@nestjs/common';
import type { MarketOverview } from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { MarketsRepository } from './markets.repository';
import { buildOverview } from './overview';

@Injectable()
export class MarketsService {
  constructor(
    private readonly repository: MarketsRepository,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** Portada de mercados: secciones, más alcistas, bajistas y activos, y cuándo se generó. */
  async getOverview(): Promise<MarketOverview> {
    return buildOverview(await this.repository.listTracked(), this.now());
  }
}
