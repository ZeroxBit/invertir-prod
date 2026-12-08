import { BadRequestException, Inject, Injectable, type PipeTransform } from '@nestjs/common';

import { CLOCK, type Clock } from '../common/clock';
import { todayForUser } from '../common/dates';
import { parseTransactionInput, type TransactionData } from './transaction-input';

/**
 * Valida el cuerpo de `POST` y `PUT /portfolio/transactions` (ver `parseTransactionInput`) con el
 * "hoy" del usuario según el reloj de la API. Responde 400 con la lista de mensajes en español.
 */
@Injectable()
export class ParseTransactionInputPipe implements PipeTransform<unknown, TransactionData> {
  constructor(@Inject(CLOCK) private readonly now: Clock) {}

  transform(value: unknown): TransactionData {
    const result = parseTransactionInput(value, todayForUser(this.now()));
    if (!result.ok) throw new BadRequestException(result.errors);
    return result.value;
  }
}
