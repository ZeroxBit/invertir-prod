import type { TransactionType } from '@invertir/shared';
import { Logger } from '@nestjs/common';

import { describeError } from '../jobs/errors';
import type { JobLogger } from '../jobs/types';
import { PrismaService } from '../prisma/prisma.service';
import type { PortfolioStore } from './ports';

/**
 * Una operación tal como la lee el cálculo de posiciones: los números en texto decimal y la fecha
 * como `YYYY-MM-DD`. Es la forma de `LedgerTransaction` de `@invertir/portfolio`.
 */
export interface LedgerRow {
  id: number;
  instrumentId: number;
  type: TransactionType;
  date: string;
  quantity: string | null;
  price: string | null;
  amount: string | null;
  fee: string;
  splitFrom: number | null;
  splitTo: number | null;
  fxRate: string | null;
}

/** Cantidades abiertas por instrumento (`openQuantities` de `@invertir/portfolio`). */
export type OpenQuantitiesFn = (transactions: readonly LedgerRow[]) => Map<number, string>;

/** Un `Decimal` de Prisma como texto sin notación exponencial (`1e-10` no es un número válido en el libro). */
const text = (value: { toFixed(): string } | null): string | null =>
  value === null ? null : value.toFixed();

/**
 * Lee `transactions` (solo lectura: la escribe la API). Las posiciones abiertas se calculan con
 * `openQuantities` del paquete `portfolio` sobre TODAS las operaciones del instrumento, porque una
 * suma en SQL no sirve con los splits.
 */
export class PrismaPortfolioStore implements PortfolioStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly openQuantities: OpenQuantitiesFn,
    private readonly logger: JobLogger = new Logger('Portafolio'),
  ) {}

  async listOpenPositionSymbols(): Promise<string[]> {
    const rows = await this.prisma.transaction.findMany({
      where: { instrument: { isActive: true } },
      select: {
        id: true,
        instrumentId: true,
        type: true,
        tradeDate: true,
        quantity: true,
        price: true,
        amount: true,
        fee: true,
        splitFrom: true,
        splitTo: true,
        fxRate: true,
        instrument: { select: { symbol: true } },
      },
      orderBy: [{ instrumentId: 'asc' }, { tradeDate: 'asc' }, { id: 'asc' }],
    });

    const byInstrument = new Map<number, { symbol: string; ledger: LedgerRow[] }>();
    for (const row of rows) {
      const entry = byInstrument.get(row.instrumentId) ?? {
        symbol: row.instrument.symbol,
        ledger: [],
      };
      entry.ledger.push({
        id: row.id,
        instrumentId: row.instrumentId,
        type: row.type,
        date: row.tradeDate.toISOString().slice(0, 10),
        quantity: text(row.quantity),
        price: text(row.price),
        amount: text(row.amount),
        fee: row.fee.toFixed(),
        splitFrom: row.splitFrom,
        splitTo: row.splitTo,
        fxRate: text(row.fxRate),
      });
      byInstrument.set(row.instrumentId, entry);
    }

    // Instrumento a instrumento: uno con operaciones mal formadas no impide seguir a los demás.
    const open: string[] = [];
    for (const [instrumentId, entry] of byInstrument) {
      try {
        if (this.openQuantities(entry.ledger).has(instrumentId)) open.push(entry.symbol);
      } catch (error) {
        this.logger.warn(
          `No se pudo calcular la posición de ${entry.symbol} (se omite): ${describeError(error)}`,
        );
      }
    }
    return open;
  }

  async listTransactionCurrencies(): Promise<string[]> {
    const rows = await this.prisma.instrument.findMany({
      where: { transactions: { some: {} } },
      select: { currency: true },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => row.currency);
  }

  async listTransactionSymbols(): Promise<string[]> {
    const rows = await this.prisma.instrument.findMany({
      where: { isActive: true, transactions: { some: {} } },
      select: { symbol: true },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => row.symbol);
  }

  async lastTransactionDates(): Promise<Map<string, Date>> {
    const rows = await this.prisma.instrument.findMany({
      where: { isActive: true, transactions: { some: {} } },
      select: {
        symbol: true,
        transactions: { select: { tradeDate: true }, orderBy: { tradeDate: 'desc' }, take: 1 },
      },
      orderBy: { id: 'asc' },
    });
    const dates = new Map<string, Date>();
    for (const row of rows) {
      const last = row.transactions[0]?.tradeDate;
      if (last) dates.set(row.symbol, last);
    }
    return dates;
  }
}
