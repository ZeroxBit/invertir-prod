import { Injectable } from '@nestjs/common';
import type { InstrumentSummary } from '@invertir/shared';
import type { DailyClose, LedgerInstrument } from '@invertir/portfolio';
import { Prisma } from '@prisma/client';

import { formatDateOnly } from '../common/dates';
import { INSTRUMENT_SUMMARY_SELECT } from '../instruments/instruments.types';
import { toInstrumentSummary } from '../instruments/instruments.mapper';
import { PrismaService } from '../prisma/prisma.service';
import type { LedgerRow } from './ledger.types';
import { addDays } from './range';
import { toLedgerRow } from './transactions.repository';

/** Un instrumento de los pares de divisas: lo que hace falta para decidir de dónde sale su tipo de cambio actual. */
export interface FxPairInstrument {
  id: number;
  symbol: string;
  /** `true` si el worker lo sigue con cotizaciones (no solo con vela diaria). */
  isTracked: boolean;
}

/** El último cierre diario de un instrumento. */
export interface LastClose {
  /** Fecha de la sesión, `YYYY-MM-DD`. */
  date: string;
  close: number;
  /** Instante de la vela (las 00:00 UTC de la sesión). */
  time: Date;
}

/** Lo que se lee del libro: las operaciones y los instrumentos que las tienen. */
export interface LedgerSnapshot {
  rows: LedgerRow[];
  instruments: LedgerInstrument[];
}

/** Acceso de LECTURA para calcular el portafolio y su histórico. */
@Injectable()
export class PortfolioRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Todas las operaciones y los instrumentos que las tienen (con su industria, de `company_profiles`). */
  async loadLedger(): Promise<LedgerSnapshot> {
    const records = await this.prisma.transaction.findMany({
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
      },
    });
    const rows = records.map(toLedgerRow);
    const ids = [...new Set(rows.map((row) => row.instrumentId))];
    if (ids.length === 0) return { rows, instruments: [] };

    const instruments = await this.prisma.instrument.findMany({
      where: { id: { in: ids } },
      select: {
        ...INSTRUMENT_SUMMARY_SELECT,
        industry: true,
        companyProfile: { select: { industry: true } },
      },
    });
    return {
      rows,
      instruments: instruments.map((instrument) => ({
        id: instrument.id,
        summary: toInstrumentSummary(instrument) satisfies InstrumentSummary,
        // La industria de Finnhub (`company_profiles`); si no hay perfil, la del propio instrumento.
        industry: instrument.companyProfile?.industry ?? instrument.industry ?? null,
      })),
    };
  }

  /** Los instrumentos de los pares de divisas indicados que existen en el catálogo. */
  findFxInstruments(pairs: readonly string[]): Promise<FxPairInstrument[]> {
    if (pairs.length === 0) return Promise.resolve([]);
    return this.prisma.instrument.findMany({
      where: { symbol: { in: [...pairs] } },
      select: { id: true, symbol: true, isTracked: true },
    });
  }

  /**
   * Cierres diarios de varios instrumentos entre dos fechas (inclusive), de cada uno en orden
   * ascendente, en UNA consulta (la clave primaria `(instrument_id, time)` la resuelve por rango).
   */
  async findDailyCloses(
    instrumentIds: readonly number[],
    from: string,
    to: string,
  ): Promise<Map<number, DailyClose[]>> {
    const closes = new Map<number, DailyClose[]>();
    if (instrumentIds.length === 0) return closes;
    const rows = await this.prisma.$queryRaw<{ instrumentId: number; time: Date; close: number }[]>`
      SELECT instrument_id AS "instrumentId", time, close
      FROM candles_1d
      WHERE instrument_id IN (${Prisma.join([...instrumentIds])})
        AND time >= ${`${from}T00:00:00.000Z`}::timestamptz
        AND time < ${`${addDays(to, 1)}T00:00:00.000Z`}::timestamptz
      ORDER BY instrument_id, time
    `;
    for (const row of rows) {
      const list = closes.get(row.instrumentId) ?? [];
      list.push({ date: formatDateOnly(row.time), close: row.close });
      closes.set(row.instrumentId, list);
    }
    return closes;
  }

  /** El último cierre diario de cada instrumento que tenga alguno, sin importar su antigüedad. */
  async findLastCloses(instrumentIds: readonly number[]): Promise<Map<number, LastClose>> {
    const last = new Map<number, LastClose>();
    if (instrumentIds.length === 0) return last;
    const rows = await this.prisma.$queryRaw<{ instrumentId: number; time: Date; close: number }[]>`
      SELECT DISTINCT ON (instrument_id) instrument_id AS "instrumentId", time, close
      FROM candles_1d
      WHERE instrument_id IN (${Prisma.join([...instrumentIds])})
      ORDER BY instrument_id, time DESC
    `;
    for (const row of rows) {
      last.set(row.instrumentId, {
        date: formatDateOnly(row.time),
        close: row.close,
        time: row.time,
      });
    }
    return last;
  }
}
