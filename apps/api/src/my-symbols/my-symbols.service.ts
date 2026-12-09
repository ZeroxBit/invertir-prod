import { Injectable } from '@nestjs/common';
import { openQuantities } from '@invertir/portfolio';

import { LEDGER_ROW_SELECT, toLedgerRow } from '../portfolio/transactions.repository';
import { PrismaService } from '../prisma/prisma.service';

/**
 * «Mis valores»: los favoritos y los instrumentos con una posición ABIERTA en el portafolio. Lo
 * comparten el calendario de resultados (la marca `mine`) y el filtro de acciones (`ver=mios`).
 *
 * Solo lee la base de datos: no pide cotizaciones, no escribe nada y no avisa al worker.
 */
@Injectable()
export class MySymbolsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Los símbolos de los favoritos y de las posiciones abiertas. La posición abierta la decide la
   * misma lógica del portafolio (`openQuantities` de `@invertir/portfolio`: compras, ventas y
   * splits; una posición cerrada o reducida a cero no cuenta).
   */
  async symbols(): Promise<Set<string>> {
    const [favorites, records] = await Promise.all([
      this.prisma.favorite.findMany({ select: { instrument: { select: { symbol: true } } } }),
      this.prisma.transaction.findMany({ select: LEDGER_ROW_SELECT }),
    ]);
    const symbols = new Set(favorites.map((favorite) => favorite.instrument.symbol));

    const openIds = [...openQuantities(records.map(toLedgerRow)).keys()];
    if (openIds.length > 0) {
      const instruments = await this.prisma.instrument.findMany({
        where: { id: { in: openIds } },
        select: { symbol: true },
      });
      for (const instrument of instruments) symbols.add(instrument.symbol);
    }
    return symbols;
  }
}
