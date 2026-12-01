import { CANDLES_MAX_LIMIT, TIMEFRAMES, type CandlesQuery, type Timeframe } from '@invertir/shared';
import { IsIn, IsOptional } from 'class-validator';

import { IsIntegerInRange, IsIsoInstant, IsNotBefore, ToInteger } from './validators';

/** Parámetros de consulta de `GET /instruments/:symbol/candles`. */
export class CandlesQueryDto implements CandlesQuery {
  @IsIn(TIMEFRAMES, {
    message: `interval es obligatorio y debe ser uno de: ${TIMEFRAMES.join(', ')} (1m es un minuto y 1M es un mes)`,
  })
  interval!: Timeframe;

  /** Inicio del rango (inclusive): solo se devuelven velas que empiecen en ese instante o después. */
  @IsOptional()
  @IsIsoInstant({
    message:
      'from debe ser una fecha ISO 8601 válida, con zona horaria si lleva hora (por ejemplo, 2026-03-02 o 2026-03-02T14:30:00Z)',
  })
  from?: string;

  /** Fin del rango (inclusive): solo se devuelven velas que empiecen en ese instante o antes. */
  @IsOptional()
  @IsIsoInstant({
    message:
      'to debe ser una fecha ISO 8601 válida, con zona horaria si lleva hora (por ejemplo, 2026-03-02 o 2026-03-02T21:00:00Z)',
  })
  @IsNotBefore('from', { message: 'to no puede ser anterior a from' })
  to?: string;

  @IsOptional()
  @ToInteger()
  @IsIntegerInRange(1, CANDLES_MAX_LIMIT, {
    message: `limit debe ser un número entero entre 1 y ${CANDLES_MAX_LIMIT}`,
  })
  limit?: number;
}
