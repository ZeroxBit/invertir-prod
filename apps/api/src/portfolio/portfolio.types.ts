import type { Prisma } from '@prisma/client';

import { INSTRUMENT_SUMMARY_SELECT } from '../instruments/instruments.types';

/** Campos de una operación que lee la API, con su instrumento. */
export const TRANSACTION_SELECT = {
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
  note: true,
  createdAt: true,
  updatedAt: true,
  instrument: { select: INSTRUMENT_SUMMARY_SELECT },
} as const satisfies Prisma.TransactionSelect;

/** Operación de la BD con su instrumento. */
export type TransactionRecord = Prisma.TransactionGetPayload<{ select: typeof TRANSACTION_SELECT }>;

/** Instrumento de una operación. */
export type PortfolioInstrumentRecord = TransactionRecord['instrument'];

/** Instrumento con lo que hace falta para decidir si se puede operar con él. */
export interface TradableInstrument extends PortfolioInstrumentRecord {
  isActive: boolean;
}

/** Filtros de `GET /portfolio/transactions`. */
export interface TransactionFilter {
  symbol?: string;
  type?: Prisma.TransactionWhereInput['type'];
  /** Fecha mínima (inclusive), `YYYY-MM-DD`. */
  from?: string;
  /** Fecha máxima (inclusive), `YYYY-MM-DD`. */
  to?: string;
  /** Solo las operaciones ANTERIORES a esta posición del orden (la página siguiente). */
  before?: { date: string; id: number };
  /** Número de operaciones que se leen (la página más una). */
  take: number;
}
