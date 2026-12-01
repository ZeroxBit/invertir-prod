import type { Candle } from '@invertir/shared';
import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import type { BackfillState, CandleStore } from './ports';
import { candleUpsertSql, chunk, toCandleRows, type CandleInterval } from './sql';

@Injectable()
export class PrismaCandleStore implements CandleStore {
  constructor(private readonly prisma: PrismaService) {}

  async upsert(
    interval: CandleInterval,
    instrumentId: number,
    candles: readonly Candle[],
  ): Promise<number> {
    const { rows } = toCandleRows(candles);
    let written = 0;
    for (const batch of chunk(rows)) {
      written += await this.prisma.$executeRaw(candleUpsertSql(interval, instrumentId, batch));
    }
    return written;
  }

  async backfillState(): Promise<BackfillState[]> {
    const instruments = await this.prisma.instrument.findMany({
      where: { isTracked: true, isActive: true },
      select: {
        id: true,
        symbol: true,
        type: true,
        candles1d: { select: { time: true }, take: 1 },
        candles1m: { select: { time: true }, take: 1 },
      },
      orderBy: { id: 'asc' },
    });
    return instruments.map((instrument) => ({
      id: instrument.id,
      symbol: instrument.symbol,
      type: instrument.type,
      has1d: instrument.candles1d.length > 0,
      has1m: instrument.candles1m.length > 0,
    }));
  }

  async lastTimes(
    interval: CandleInterval,
    instrumentIds: readonly number[],
  ): Promise<Map<number, Date>> {
    const where = { instrumentId: { in: [...instrumentIds] } };
    const groups =
      interval === '1m'
        ? await this.prisma.candle1m.groupBy({ by: ['instrumentId'], where, _max: { time: true } })
        : await this.prisma.candle1d.groupBy({ by: ['instrumentId'], where, _max: { time: true } });
    const times = new Map<number, Date>();
    for (const group of groups) {
      if (group._max.time) times.set(group.instrumentId, group._max.time);
    }
    return times;
  }
}
