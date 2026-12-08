import { NOTIFICATIONS_MAX_LIMIT, type NotificationsQuery } from '@invertir/shared';
import { MAX_CURSOR_LENGTH } from '../../common/cursor';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

import { IsIntegerInRange, ToInteger } from '../../instruments/dto/validators';

/** Convierte `"true"` y `"false"` en booleanos; cualquier otra cosa se deja para que la rechace la validación. */
const ToBoolean = (): PropertyDecorator =>
  Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  );

/** Parámetros de consulta de `GET /notifications`. */
export class NotificationsQueryDto implements NotificationsQuery {
  /** Solo los avisos sin leer (`true`); `false` o sin indicar, todos. */
  @IsOptional()
  @ToBoolean()
  @IsBoolean({ message: 'unread debe ser true o false' })
  unread?: boolean;

  /** Cursor opaco de la página siguiente. Su validez la comprueba el servicio. */
  @IsOptional()
  @IsString({ message: 'cursor no es válido' })
  @MaxLength(MAX_CURSOR_LENGTH, { message: 'cursor no es válido' })
  cursor?: string;

  @IsOptional()
  @ToInteger()
  @IsIntegerInRange(1, NOTIFICATIONS_MAX_LIMIT, {
    message: `limit debe ser un número entero entre 1 y ${NOTIFICATIONS_MAX_LIMIT}`,
  })
  limit?: number;
}
