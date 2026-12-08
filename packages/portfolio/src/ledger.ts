import { TRANSACTION_TYPES, type TransactionType } from '@invertir/shared';

import { assertIsoDate } from './dates';
import { D, ZERO, parseDecimal, quantityText, type Dec } from './decimal';
import type { LedgerTransaction } from './types';

/**
 * Cantidad por debajo de la cual una posición se considera cerrada ("polvo"). Un split como 3 a 2
 * deja cantidades con periodos infinitos que nadie puede escribir exactas; tras una venta que deja
 * menos de esto, la posición se cierra con cantidad 0, y una venta que excede lo que se tenía en
 * menos de esto se acepta como venta total.
 */
export const DUST_QUANTITY = 1e-9;

const DUST: Dec = new D(DUST_QUANTITY);
const NEGATIVE_DUST: Dec = DUST.neg();

/** Orden de los tipos de operación dentro de un mismo día: splits, compras, ventas y dividendos. */
const TYPE_ORDER: Record<TransactionType, number> = { split: 0, buy: 1, sell: 2, dividend: 3 };

/**
 * Ordena las operaciones en el orden en que se aplican: por fecha y, el mismo día, splits, compras,
 * ventas y dividendos (sin importar en cuál se capturaron); a igualdad, por `id`. Devuelve una copia.
 */
export function sortLedger<T extends LedgerTransaction>(transactions: readonly T[]): T[] {
  return [...transactions].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const byType = TYPE_ORDER[a.type] - TYPE_ORDER[b.type];
    return byType !== 0 ? byType : a.id - b.id;
  });
}

/** Una operación con los números ya leídos como `Decimal` (cero en lo que su tipo no usa). */
export interface ParsedTransaction {
  id: number;
  instrumentId: number;
  type: TransactionType;
  date: string;
  quantity: Dec;
  price: Dec;
  amount: Dec;
  fee: Dec;
  splitFrom: number;
  splitTo: number;
  /** Dólares por unidad principal escritos por el usuario, o `null` si es automático. */
  fxRate: Dec | null;
}

/** Lee un campo de texto obligatorio de una operación. */
function requiredDecimal(tx: LedgerTransaction, field: 'quantity' | 'price' | 'amount'): Dec {
  const text = tx[field];
  if (text === null || text === undefined) {
    throw new RangeError(`La operación ${tx.id} (${tx.type}) no tiene ${field}`);
  }
  return parseDecimal(text, `${field} de la operación ${tx.id}`);
}

/** Lee una operación: valida su tipo, su fecha y los números que lleva. */
function parseTransaction(tx: LedgerTransaction): ParsedTransaction {
  if (!(TRANSACTION_TYPES as readonly string[]).includes(tx.type)) {
    throw new RangeError(`La operación ${tx.id} tiene un tipo desconocido: "${String(tx.type)}"`);
  }
  assertIsoDate(tx.date, `La fecha de la operación ${tx.id}`);
  const isTrade = tx.type === 'buy' || tx.type === 'sell';
  let splitFrom = 1;
  let splitTo = 1;
  if (tx.type === 'split') {
    const { splitFrom: from, splitTo: to } = tx;
    if (from === null || to === null || !(from > 0) || !(to > 0)) {
      throw new RangeError(
        `La operación ${tx.id} (split) necesita splitFrom y splitTo mayores que 0`,
      );
    }
    splitFrom = from;
    splitTo = to;
  }
  let fxRate: Dec | null = null;
  if (tx.fxRate !== null && tx.fxRate !== undefined) {
    fxRate = parseDecimal(tx.fxRate, `fxRate de la operación ${tx.id}`);
    if (!fxRate.gt(0)) {
      throw new RangeError(`fxRate de la operación ${tx.id} debe ser mayor que 0: "${tx.fxRate}"`);
    }
  }
  return {
    id: tx.id,
    instrumentId: tx.instrumentId,
    type: tx.type,
    date: tx.date,
    quantity: isTrade ? requiredDecimal(tx, 'quantity') : ZERO,
    price: isTrade ? requiredDecimal(tx, 'price') : ZERO,
    amount: tx.type === 'dividend' ? requiredDecimal(tx, 'amount') : ZERO,
    fee: tx.type === 'split' ? ZERO : parseDecimal(tx.fee, `fee de la operación ${tx.id}`),
    splitFrom,
    splitTo,
    fxRate,
  };
}

/** Ordena el libro (ver {@link sortLedger}) y lee los números de cada operación. */
export function parseLedger(transactions: readonly LedgerTransaction[]): ParsedTransaction[] {
  return sortLedger(transactions).map(parseTransaction);
}

/** Agrupa operaciones (ya ordenadas) por instrumento, con los instrumentos por `id` ascendente. */
export function groupByInstrument(
  transactions: readonly ParsedTransaction[],
): Map<number, ParsedTransaction[]> {
  const groups = new Map<number, ParsedTransaction[]>();
  for (const tx of transactions) {
    const group = groups.get(tx.instrumentId);
    if (group === undefined) groups.set(tx.instrumentId, [tx]);
    else group.push(tx);
  }
  return new Map([...groups.entries()].sort((a, b) => a[0] - b[0]));
}

/** Resultado de aplicar una operación a la cantidad de una posición. */
export interface QuantityStep {
  /** Cantidad tras la operación. */
  quantity: Dec;
  /** `true` si es una venta que deja la posición cerrada (menos de {@link DUST_QUANTITY}). */
  closed: boolean;
  /** `true` si es una venta que excede lo que se tenía (en {@link DUST_QUANTITY} o más). */
  oversold: boolean;
}

/**
 * Aplica una operación a la cantidad de una posición:
 * - compra: suma;
 * - venta: resta; si queda menos de {@link DUST_QUANTITY}, la posición se cierra (cantidad 0) y, si
 *   se vendió más de lo que había, solo se acepta cuando el exceso es menor que eso;
 * - split: multiplica por `splitTo / splitFrom`;
 * - dividendo: no la cambia.
 */
export function stepQuantity(quantity: Dec, tx: ParsedTransaction): QuantityStep {
  switch (tx.type) {
    case 'buy':
      return { quantity: quantity.plus(tx.quantity), closed: false, oversold: false };
    case 'sell': {
      const remaining = quantity.minus(tx.quantity);
      const oversold = remaining.lte(NEGATIVE_DUST);
      const closed = remaining.lt(DUST);
      return { quantity: closed ? ZERO : remaining, closed, oversold };
    }
    case 'split':
      return {
        quantity: quantity.isZero() ? quantity : quantity.times(tx.splitTo).div(tx.splitFrom),
        closed: false,
        oversold: false,
      };
    case 'dividend':
      return { quantity, closed: false, oversold: false };
  }
}

/** Primer problema de un libro de operaciones. */
export type LedgerProblem =
  | {
      /** Una venta supera lo que se tenía en esa fecha. */
      code: 'insufficient_quantity';
      /** Instrumento de la venta. */
      instrumentId: number;
      /** Operación (la venta) que no se puede cubrir. */
      transactionId: number;
      /** Fecha de la venta, `YYYY-MM-DD`. */
      date: string;
      /** Unidades que se tenían, texto decimal. */
      available: string;
      /** Unidades que se pretendían vender, texto decimal. */
      requested: string;
    }
  | {
      /** Un dividendo sin ninguna compra en esa fecha o antes. */
      code: 'dividend_without_position';
      /** Instrumento del dividendo. */
      instrumentId: number;
      /** Operación (el dividendo) sin posición. */
      transactionId: number;
      /** Fecha del dividendo, `YYYY-MM-DD`. */
      date: string;
    };

/** Resultado de {@link validateLedger}: correcto o el primer problema. */
export type LedgerValidation = { ok: true } | ({ ok: false } & LedgerProblem);

/**
 * Valida un libro de operaciones en el orden cronológico de aplicación (ver {@link sortLedger}) y, por
 * instrumento:
 * - ninguna venta puede superar lo que se tenía en esa fecha (`insufficient_quantity`); un exceso de
 *   menos de {@link DUST_QUANTITY} se acepta como venta total;
 * - un dividendo necesita alguna compra en esa fecha o antes (`dividend_without_position`). Un
 *   dividendo después de vender todo es válido: se cobra más tarde.
 *
 * Devuelve el PRIMER problema, en ese orden cronológico.
 *
 * @throws {RangeError} Si una operación está mal formada (fecha o números inválidos).
 */
export function validateLedger(transactions: readonly LedgerTransaction[]): LedgerValidation {
  const states = new Map<number, { quantity: Dec; hasBuy: boolean }>();
  for (const tx of parseLedger(transactions)) {
    let state = states.get(tx.instrumentId);
    if (state === undefined) {
      state = { quantity: ZERO, hasBuy: false };
      states.set(tx.instrumentId, state);
    }
    if (tx.type === 'dividend') {
      if (!state.hasBuy) {
        return {
          ok: false,
          code: 'dividend_without_position',
          instrumentId: tx.instrumentId,
          transactionId: tx.id,
          date: tx.date,
        };
      }
      continue;
    }
    if (tx.type === 'buy') state.hasBuy = true;
    const step = stepQuantity(state.quantity, tx);
    if (step.oversold) {
      return {
        ok: false,
        code: 'insufficient_quantity',
        instrumentId: tx.instrumentId,
        transactionId: tx.id,
        date: tx.date,
        available: quantityText(state.quantity),
        requested: quantityText(tx.quantity),
      };
    }
    state.quantity = step.quantity;
  }
  return { ok: true };
}

/**
 * Posiciones abiertas del libro: `instrumentId` a cantidad (texto decimal), solo las que tienen más de
 * cero unidades, por `instrumentId` ascendente. Lo usa el worker para saber qué instrumentos seguir.
 *
 * No valida el libro: una venta de más se toma como venta total.
 *
 * @throws {RangeError} Si una operación está mal formada (fecha o números inválidos).
 */
export function openQuantities(transactions: readonly LedgerTransaction[]): Map<number, string> {
  const quantities = new Map<number, Dec>();
  for (const tx of parseLedger(transactions)) {
    quantities.set(
      tx.instrumentId,
      stepQuantity(quantities.get(tx.instrumentId) ?? ZERO, tx).quantity,
    );
  }
  const open = new Map<number, string>();
  for (const id of [...quantities.keys()].sort((a, b) => a - b)) {
    const quantity = quantities.get(id) as Dec;
    if (quantity.gt(0)) open.set(id, quantityText(quantity));
  }
  return open;
}
