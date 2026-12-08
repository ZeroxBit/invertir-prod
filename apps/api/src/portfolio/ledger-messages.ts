import { MAX_OPEN_POSITIONS } from '@invertir/shared';

import { formatLongDate } from '../common/dates';
import {
  DIVIDEND_WITHOUT_POSITION_CODE,
  InsufficientQuantityException,
  LedgerConflictException,
  MAX_OPEN_POSITIONS_CODE,
} from './portfolio.errors';
import type { LedgerFailure } from './ledger-rules';

/** Qué se estaba haciendo cuando el libro resultó inválido. */
export type LedgerAction = 'create' | 'update' | 'delete';

/** Contexto para redactar el mensaje de un fallo del libro. */
export interface LedgerFailureContext {
  action: LedgerAction;
  /** La operación que se crea, edita o borra (en una creación, la recién guardada). */
  transactionId: number;
  /** Símbolo del instrumento del fallo. */
  symbol: string;
}

/** Mensaje del 409 por superar el máximo de posiciones abiertas. */
export const MAX_OPEN_POSITIONS_ERROR = `Has alcanzado el máximo de ${MAX_OPEN_POSITIONS} posiciones abiertas: vende alguna antes de abrir otra`;

/** Qué hay que hacer con la operación que causa el problema, según lo que se estaba haciendo. */
function fixHint(action: LedgerAction): string {
  return action === 'delete'
    ? 'No se puede borrar esta operación'
    : 'No se puede guardar este cambio';
}

/**
 * Convierte el primer problema del libro en el 409 que se devuelve, con un mensaje en español listo
 * para mostrar. El problema puede estar en la propia operación (una venta de más) o en OTRA posterior
 * que dejaría de cubrirse (al borrar o editar una compra, o al mover su fecha): el mensaje distingue
 * los dos casos.
 */
export function ledgerFailureException(
  failure: LedgerFailure,
  context: LedgerFailureContext,
): InsufficientQuantityException | LedgerConflictException {
  const { symbol } = context;
  if (failure.code === 'max_open_positions') {
    return new LedgerConflictException(MAX_OPEN_POSITIONS_ERROR, MAX_OPEN_POSITIONS_CODE, {
      maxOpenPositions: MAX_OPEN_POSITIONS,
    });
  }

  const own = context.action !== 'delete' && failure.transactionId === context.transactionId;

  if (failure.code === 'dividend_without_position') {
    const when = formatLongDate(failure.date);
    const message = own
      ? `No puedes registrar un dividendo de ${symbol} el ${when}: ese día todavía no tenías ninguna posición (falta una compra anterior).`
      : `${fixHint(context.action)}: el dividendo de ${symbol} del ${when} se quedaría sin una compra anterior. Ajusta o borra antes ese dividendo.`;
    return new LedgerConflictException(message, DIVIDEND_WITHOUT_POSITION_CODE, {
      symbol,
      date: failure.date,
    });
  }

  const { date, available, requested } = failure;
  // En el mensaje, la fecha para leer; en `details`, la ISO.
  const when = formatLongDate(date);
  const message = own
    ? `No puedes vender ${requested} ${symbol} el ${when}: ${
        isZero(available) ? 'ese día no tenías ninguna' : `ese día solo tenías ${available}`
      }.`
    : `${fixHint(context.action)}: la venta de ${requested} ${symbol} del ${when} se quedaría sin unidades suficientes (${
        isZero(available) ? 'no tendrías ninguna' : `solo tendrías ${available}`
      }). Ajusta o borra antes esa venta.`;
  return new InsufficientQuantityException(message, { symbol, date, available, requested });
}

/** `true` si un texto decimal vale cero. */
function isZero(text: string): boolean {
  return /^0(\.0+)?$/.test(text);
}
