import { MAX_OPEN_POSITIONS } from '@invertir/shared';
import { openQuantities, validateLedger, type LedgerProblem } from '@invertir/portfolio';

import type { LedgerRow } from './ledger.types';

/** Lo que cambia una escritura en el libro: cómo estaba, cómo quedaría y qué instrumentos toca. */
export interface LedgerChange {
  /** Todas las operaciones antes del cambio. */
  before: readonly LedgerRow[];
  /** Todas las operaciones DESPUÉS del cambio. */
  after: readonly LedgerRow[];
  /** Instrumentos afectados: al editar con cambio de símbolo, el viejo y el nuevo. */
  affectedInstrumentIds: readonly number[];
}

/** Por qué el cambio no es válido. */
export type LedgerFailure =
  | LedgerProblem
  | {
      /** Se abrirían más posiciones de las que se permiten. */
      code: 'max_open_positions';
      /** Posiciones abiertas que quedarían. */
      open: number;
    };

/**
 * Valida un cambio del libro de operaciones. Devuelve el primer problema, o `null` si es válido:
 *
 * - Cronología: en los instrumentos afectados ninguna venta puede superar lo que se tenía en su fecha
 *   (`insufficient_quantity`) y ningún dividendo puede quedar sin una compra anterior
 *   (`dividend_without_position`), aunque el problema esté en una operación POSTERIOR a la que se
 *   crea, edita o borra (por ejemplo, borrar una compra que una venta posterior necesita).
 * - Máximo de {@link MAX_OPEN_POSITIONS} posiciones abiertas: solo se rechaza el cambio que ABRE más
 *   (uno que no aumenta el número de posiciones no se bloquea, por si ya se estaba por encima).
 */
export function findLedgerFailure(change: LedgerChange): LedgerFailure | null {
  const affected = new Set(change.affectedInstrumentIds);
  const result = validateLedger(change.after.filter((row) => affected.has(row.instrumentId)));
  if (!result.ok) return result;

  const openAfter = openQuantities(change.after).size;
  if (openAfter > MAX_OPEN_POSITIONS && openAfter > openQuantities(change.before).size) {
    return { code: 'max_open_positions', open: openAfter };
  }
  return null;
}
