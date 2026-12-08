import type { MarkReadPayload } from '@invertir/shared';
import { ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsOptional, Min } from 'class-validator';

/** Número máximo de avisos que se pueden marcar de una vez por su `id`. */
export const MARK_READ_MAX_IDS = 500;

/**
 * Cuerpo de `POST /notifications/read`. Sin `ids` (o sin cuerpo) se marcan TODOS los avisos sin
 * leer; con una lista vacía, ninguno.
 */
export class MarkReadDto implements MarkReadPayload {
  @IsOptional()
  @IsArray({ message: 'ids debe ser una lista de identificadores' })
  @ArrayMaxSize(MARK_READ_MAX_IDS, {
    message: `ids admite como máximo ${MARK_READ_MAX_IDS} identificadores`,
  })
  @ArrayUnique({ message: 'ids no puede repetir identificadores' })
  @IsInt({ each: true, message: 'cada id debe ser un número entero mayor que cero' })
  @Min(1, { each: true, message: 'cada id debe ser un número entero mayor que cero' })
  ids?: number[];
}
