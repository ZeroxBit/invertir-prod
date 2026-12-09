import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';

import {
  parseCreateSavedScreen,
  parseUpdateSavedScreen,
  type SavedScreenChanges,
  type SavedScreenData,
} from './saved-screen-input';

/** Valida el cuerpo de `POST /screener/saved`. Responde 400 con los mensajes en español. */
@Injectable()
export class ParseCreateSavedScreenPipe implements PipeTransform<unknown, SavedScreenData> {
  transform(value: unknown): SavedScreenData {
    const result = parseCreateSavedScreen(value);
    if (!result.ok) throw new BadRequestException(result.errors);
    return result.value;
  }
}

/** Valida el cuerpo de `PATCH /screener/saved/:id`. Responde 400 con los mensajes en español. */
@Injectable()
export class ParseUpdateSavedScreenPipe implements PipeTransform<unknown, SavedScreenChanges> {
  transform(value: unknown): SavedScreenChanges {
    const result = parseUpdateSavedScreen(value);
    if (!result.ok) throw new BadRequestException(result.errors);
    return result.value;
  }
}
