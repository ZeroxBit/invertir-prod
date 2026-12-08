import { PERIOD_TYPES, type PeriodType } from '@invertir/shared';
import { IsIn, IsOptional } from 'class-validator';

import { PERIOD_ERROR } from './financials-query.dto';

/** Parámetros de consulta de `GET /instruments/:symbol/ratios/history`. */
export class RatiosHistoryQueryDto {
  /** `annual` (por defecto) o `quarter`. */
  @IsOptional()
  @IsIn(PERIOD_TYPES, { message: PERIOD_ERROR })
  period?: PeriodType;
}
