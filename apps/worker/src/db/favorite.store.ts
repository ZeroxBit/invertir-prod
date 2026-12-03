import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import type { FavoriteStore } from './ports';

/** `favorites` unida con `instruments`: solo los favoritos de instrumentos activos. */
@Injectable()
export class PrismaFavoriteStore implements FavoriteStore {
  constructor(private readonly prisma: PrismaService) {}

  async listFavoriteSymbols(): Promise<string[]> {
    const rows = await this.prisma.favorite.findMany({
      where: { instrument: { isActive: true } },
      select: { instrument: { select: { symbol: true } } },
      orderBy: [{ position: 'asc' }, { instrumentId: 'asc' }],
    });
    return rows.map((row) => row.instrument.symbol);
  }
}
