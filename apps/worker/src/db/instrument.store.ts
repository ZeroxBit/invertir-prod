import type { Instrument } from '@invertir/shared';
import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import type { InstrumentStore, TrackedInstrument } from './ports';
import {
  chunk,
  deactivateMissingSql,
  instrumentUpsertSql,
  toInstrumentRows,
  trackedFlagsSql,
} from './sql';

@Injectable()
export class PrismaInstrumentStore implements InstrumentStore {
  constructor(private readonly prisma: PrismaService) {}

  countAll(): Promise<number> {
    return this.prisma.instrument.count();
  }

  countActive(): Promise<number> {
    return this.prisma.instrument.count({ where: { isActive: true } });
  }

  async lastUpdatedAt(): Promise<Date | null> {
    const result = await this.prisma.instrument.aggregate({ _max: { updatedAt: true } });
    return result._max.updatedAt;
  }

  async upsertCatalog(
    instruments: readonly Instrument[],
    tracked: ReadonlySet<string>,
  ): Promise<number> {
    let written = 0;
    for (const batch of chunk(toInstrumentRows(instruments, tracked))) {
      written += await this.prisma.$executeRaw(instrumentUpsertSql(batch));
    }
    return written;
  }

  syncTrackedFlags(tracked: readonly string[]): Promise<number> {
    return this.prisma.$executeRaw(trackedFlagsSql(tracked));
  }

  deactivateMissing(keep: readonly string[]): Promise<number> {
    return this.prisma.$executeRaw(deactivateMissingSql(keep));
  }

  listTracked(): Promise<TrackedInstrument[]> {
    return this.prisma.instrument.findMany({
      where: { isTracked: true, isActive: true },
      select: { id: true, symbol: true, type: true },
      orderBy: { id: 'asc' },
    });
  }

  async listActiveBySymbols(symbols: readonly string[]): Promise<TrackedInstrument[]> {
    if (symbols.length === 0) return [];
    return this.prisma.instrument.findMany({
      where: { symbol: { in: [...symbols] }, isActive: true },
      select: { id: true, symbol: true, type: true },
      orderBy: { id: 'asc' },
    });
  }
}
