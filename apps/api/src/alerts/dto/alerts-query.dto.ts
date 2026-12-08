import { IsOptional } from 'class-validator';

import { IsSymbolParam, NormalizeSymbol } from '../../portfolio/dto/validators';

/** Parámetros de consulta de `GET /alerts`. */
export class AlertsQueryDto {
  /** Solo las alertas de este símbolo. Se normaliza (mayúsculas y sin espacios) antes de validarlo. */
  @IsOptional()
  @NormalizeSymbol()
  @IsSymbolParam()
  symbol?: string;
}
