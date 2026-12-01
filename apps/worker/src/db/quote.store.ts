import type { Quote } from '@invertir/shared';
import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import type { QuoteStore } from './ports';
import { chunk, quoteUpsertSql, toQuoteRows } from './sql';

@Injectable()
export class PrismaQuoteStore implements QuoteStore {
  constructor(private readonly prisma: PrismaService) {}

  async upsertMany(
    quotes: readonly Quote[],
    idBySymbol: ReadonlyMap<string, number>,
    now: Date,
  ): Promise<number> {
    let written = 0;
    for (const batch of chunk(toQuoteRows(quotes, idBySymbol, now))) {
      written += await this.prisma.$executeRaw(quoteUpsertSql(batch));
    }
    return written;
  }

  async writtenAt(instrumentIds: readonly number[]): Promise<Map<number, Date>> {
    const rows = await this.prisma.quoteLatest.findMany({
      where: { instrumentId: { in: [...instrumentIds] } },
      select: { instrumentId: true, updatedAt: true },
    });
    return new Map(rows.map((row) => [row.instrumentId, row.updatedAt]));
  }
}
