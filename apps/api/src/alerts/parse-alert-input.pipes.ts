import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';

import {
  parseCreateAlert,
  parseUpdateAlert,
  type AlertChanges,
  type NewAlertData,
} from './alert-input';

/** Valida el cuerpo de `POST /alerts` y `POST /alerts/preview`. Responde 400 con los mensajes en español. */
@Injectable()
export class ParseCreateAlertPipe implements PipeTransform<unknown, NewAlertData> {
  transform(value: unknown): NewAlertData {
    const result = parseCreateAlert(value);
    if (!result.ok) throw new BadRequestException(result.errors);
    return result.value;
  }
}

/** Valida el cuerpo de `PATCH /alerts/:id`. Responde 400 con los mensajes en español. */
@Injectable()
export class ParseUpdateAlertPipe implements PipeTransform<unknown, AlertChanges> {
  transform(value: unknown): AlertChanges {
    const result = parseUpdateAlert(value);
    if (!result.ok) throw new BadRequestException(result.errors);
    return result.value;
  }
}
