import type { TransactionType } from '@invertir/shared';

/**
 * Una operación del libro tal como la leen la validación cronológica y el cálculo del portafolio
 * (`LedgerTransaction` de `@invertir/portfolio`): números como texto decimal y fecha `YYYY-MM-DD`.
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

/** Lo que se guarda de una operación (sin `id` ni fechas de registro). */
export interface TransactionWrite {
  instrumentId: number;
  type: TransactionType;
  /** `YYYY-MM-DD`. */
  date: string;
  quantity: string | null;
  price: string | null;
  amount: string | null;
  fee: string;
  splitFrom: number | null;
  splitTo: number | null;
  fxRate: string | null;
  note: string | null;
}
