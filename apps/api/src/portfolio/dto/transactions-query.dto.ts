import {
  TRANSACTIONS_MAX_LIMIT,
  TRANSACTION_TYPES,
  type TransactionType,
  type TransactionsQuery,
} from '@invertir/shared';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { MAX_CURSOR_LENGTH } from '../../common/cursor';
import {
  IsCalendarDate,
  IsNotBeforeDate,
  IsSymbolParam,
  NormalizeSymbol,
} from '../../common/validators';
import { IsIntegerInRange, ToInteger } from '../../instruments/dto/validators';

/** Parámetros de consulta de `GET /portfolio/transactions`. */
export class TransactionsQueryDto implements TransactionsQuery {
  /** Solo las operaciones de este símbolo. Se normaliza (mayúsculas y sin espacios) antes de validarlo. */
  @IsOptional()
  @NormalizeSymbol()
  @IsSymbolParam()
  symbol?: string;

  /** Solo las operaciones de este tipo. */
  @IsOptional()
  @IsIn(TRANSACTION_TYPES, { message: `type debe ser uno de: ${TRANSACTION_TYPES.join(', ')}` })
  type?: TransactionType;

  /** Desde esta fecha (inclusive). */
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  /** Hasta esta fecha (inclusive). */
  @IsOptional()
  @IsCalendarDate()
  @IsNotBeforeDate('from', { message: 'to no puede ser anterior a from' })
  to?: string;

  /** Cursor opaco de la página siguiente. Su validez la comprueba el servicio. */
  @IsOptional()
  @IsString({ message: 'cursor no es válido' })
  @MaxLength(MAX_CURSOR_LENGTH, { message: 'cursor no es válido' })
  cursor?: string;

  @IsOptional()
  @ToInteger()
  @IsIntegerInRange(1, TRANSACTIONS_MAX_LIMIT, {
    message: `limit debe ser un número entero entre 1 y ${TRANSACTIONS_MAX_LIMIT}`,
  })
  limit?: number;
}
