import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import type { AlertStore } from './ports';

/** `alerts` unida con `instruments`: los instrumentos activos con alguna alerta en estado `active`. */
@Injectable()
export class PrismaAlertStore implements AlertStore {
  constructor(private readonly prisma: PrismaService) {}

  async listActiveAlertSymbols(): Promise<string[]> {
    const rows = await this.prisma.instrument.findMany({
      where: { isActive: true, alerts: { some: { status: 'active' } } },
      select: { symbol: true },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => row.symbol);
  }
}
