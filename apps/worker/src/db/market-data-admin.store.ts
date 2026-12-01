import { Injectable } from '@nestjs/common';

import type { MarketDataAdmin, MarketDataCounts } from '../data-kind/data-kind';
import { PrismaService } from '../prisma/prisma.service';

/** Administración del historial de mercado (velas y cotizaciones). */
@Injectable()
export class PrismaMarketDataAdmin implements MarketDataAdmin {
  constructor(private readonly prisma: PrismaService) {}

  async hasCandles(): Promise<boolean> {
    const [minute, day] = await Promise.all([
      this.prisma.candle1m.findFirst({ select: { instrumentId: true } }),
      this.prisma.candle1d.findFirst({ select: { instrumentId: true } }),
    ]);
    return minute !== null || day !== null;
  }

  async counts(): Promise<MarketDataCounts> {
    const [candles1m, candles1d, quotesLatest] = await Promise.all([
      this.prisma.candle1m.count(),
      this.prisma.candle1d.count(),
      this.prisma.quoteLatest.count(),
    ]);
    return { candles1m, candles1d, quotesLatest };
  }

  async truncate(): Promise<void> {
    // Solo estas tres tablas: `instruments` y `app_settings` se conservan.
    await this.prisma.$executeRawUnsafe('TRUNCATE TABLE candles_1m, candles_1d, quotes_latest');
  }
}
