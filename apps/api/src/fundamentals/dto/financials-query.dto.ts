import { FINANCIALS_MAX_LIMIT, PERIOD_TYPES, type PeriodType } from '@invertir/shared';
import { IsIn, IsOptional } from 'class-validator';

import { IsIntegerInRange, ToInteger } from '../../instruments/dto/validators';

/** Mayor número de periodos que admite cualquier `limit` (el del periodo trimestral). */
const ABSOLUTE_MAX_LIMIT = Math.max(...Object.values(FINANCIALS_MAX_LIMIT));

/** Mensaje de `period` no válido, en español. */
export const PERIOD_ERROR = `period debe ser uno de: ${PERIOD_TYPES.join(', ')}`;

/**
 * Parámetros de consulta de `GET /instruments/:symbol/financials`. El máximo de `limit` depende del
 * periodo (12 años o 24 trimestres): lo comprueba `resolveFinancialsLimit`.
 */
export class FinancialsQueryDto {
  /** `annual` (por defecto) o `quarter`. */
  @IsOptional()
  @IsIn(PERIOD_TYPES, { message: PERIOD_ERROR })
  period?: PeriodType;

  /** Número de periodos; por defecto 10 años o 12 trimestres. */
  @IsOptional()
  @ToInteger()
  @IsIntegerInRange(1, ABSOLUTE_MAX_LIMIT, {
    message: `limit debe ser un número entero entre 1 y ${FINANCIALS_MAX_LIMIT.annual} (años) o ${FINANCIALS_MAX_LIMIT.quarter} (trimestres)`,
  })
  limit?: number;
}
