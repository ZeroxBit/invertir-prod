import { TECHNICAL_TIMEFRAMES, type TechnicalTimeframe } from '@invertir/shared';
import { IsIn, IsOptional } from 'class-validator';

/** Parámetros de consulta de `GET /instruments/:symbol/technical`. */
export class TechnicalQueryDto {
  /** Temporalidad del análisis; por defecto `1d`. */
  @IsOptional()
  @IsIn(TECHNICAL_TIMEFRAMES, {
    message: `interval debe ser uno de: ${TECHNICAL_TIMEFRAMES.join(', ')} (1m no tiene análisis técnico)`,
  })
  interval?: TechnicalTimeframe;
}
