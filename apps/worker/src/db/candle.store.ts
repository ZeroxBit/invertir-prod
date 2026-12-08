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

  async backfillState(dailyOnlySymbols: readonly string[] = []): Promise<BackfillState[]> {
    const instruments = await this.prisma.instrument.findMany({
      where: {
        isActive: true,
        OR: [{ isTracked: true }, { symbol: { in: [...dailyOnlySymbols] } }],
      },
      select: {
        id: true,
        symbol: true,
        type: true,
        isTracked: true,
        candles1d: { select: { time: true }, orderBy: { time: 'desc' }, take: 1 },
        candles1m: { select: { time: true }, take: 1 },
      },
      orderBy: { id: 'asc' },
    });
    return instruments.map((instrument) => ({
      id: instrument.id,
      symbol: instrument.symbol,
      type: instrument.type,
      has1d: instrument.candles1d.length > 0,
      last1d: instrument.candles1d[0]?.time ?? null,
      has1m: instrument.candles1m.length > 0,
      // Seguido del todo manda sobre "solo diario" (por ejemplo, un par que también es favorito).
      dailyOnly: !instrument.isTracked,
    }));
  }

  async closesAt(instrumentId: number, times: readonly number[]): Promise<Map<number, number>> {
    if (times.length === 0) return new Map();
    const rows = await this.prisma.candle1d.findMany({
      where: { instrumentId, time: { in: times.map((time) => new Date(time * 1000)) } },
      select: { time: true, close: true },
    });
    return new Map(rows.map((row) => [Math.round(row.time.getTime() / 1000), row.close]));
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
