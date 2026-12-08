import { ConflictException } from '@nestjs/common';
import {
  INSUFFICIENT_QUANTITY_ERROR_CODE,
  type InsufficientQuantityDetails,
  type InsufficientQuantityErrorBody,
} from '@invertir/shared';

/** Códigos de los demás 409 del libro de operaciones (el del primero es el del contrato de shared). */
export const DIVIDEND_WITHOUT_POSITION_CODE = 'dividend_without_position';
export const MAX_OPEN_POSITIONS_CODE = 'max_open_positions';

/**
 * 409 `insufficient_quantity`: una venta (la que se guarda u otra posterior) dejaría más unidades
 * vendidas de las que se tenían en esa fecha. El cuerpo es un `InsufficientQuantityErrorBody`.
 */
export class InsufficientQuantityException extends ConflictException {
  constructor(message: string, details: InsufficientQuantityDetails) {
    const body: InsufficientQuantityErrorBody = {
      statusCode: 409,
      message,
      error: 'Conflict',
      code: INSUFFICIENT_QUANTITY_ERROR_CODE,
      details,
    };
    super(body);
  }
}

/** 409 con un `code` y `details`: el mismo cuerpo que `insufficient_quantity`, para los demás casos. */
export class LedgerConflictException extends ConflictException {
  constructor(
    message: string,
    code: typeof DIVIDEND_WITHOUT_POSITION_CODE | typeof MAX_OPEN_POSITIONS_CODE,
    details: Record<string, string | number>,
  ) {
    super({ statusCode: 409, message, error: 'Conflict', code, details });
  }
}
