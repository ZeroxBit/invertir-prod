import type { EarningsCalendarQuery } from '@invertir/shared';
import { IsOptional } from 'class-validator';

import {
  IsCalendarDate,
  IsNotBeforeDate,
  IsSymbolParam,
  NormalizeSymbol,
} from '../../common/validators';

/**
 * Parámetros de consulta de `GET /calendar/earnings`. Aquí solo se comprueba cada valor por
 * separado; el tamaño del rango, que depende de si hay `symbol`, lo comprueba `resolveCalendarRange`.
 */
export class CalendarQueryDto implements EarningsCalendarQuery {
  /** Primer día del rango (inclusive). */
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  /** Último día del rango (inclusive). */
  @IsOptional()
  @IsCalendarDate()
  @IsNotBeforeDate('from', { message: 'to no puede ser anterior a from' })
  to?: string;

  /** Solo los resultados de esta empresa. Se normaliza (mayúsculas y sin espacios) antes de validarlo. */
  @IsOptional()
  @NormalizeSymbol()
  @IsSymbolParam()
  symbol?: string;
}
