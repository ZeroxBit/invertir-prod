import { Transform } from 'class-transformer';
import { IsOptional, Length } from 'class-validator';

import { IsIntegerInRange, ToInteger } from './validators';

/** Número de resultados de la búsqueda si no se indica `limit`. */
export const SEARCH_DEFAULT_LIMIT = 10;

/** Número máximo de resultados de la búsqueda (`limit`). */
export const SEARCH_MAX_LIMIT = 50;

/** Longitud máxima del texto de búsqueda (`q`). */
export const SEARCH_MAX_QUERY_LENGTH = 50;

/** Parámetros de consulta de `GET /instruments/search`. */
export class SearchQueryDto {
  /** Texto a buscar (símbolo o nombre). Se recortan los espacios de los extremos. */
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : ''))
  @Length(1, SEARCH_MAX_QUERY_LENGTH, {
    message: `q es obligatorio y debe tener entre 1 y ${SEARCH_MAX_QUERY_LENGTH} caracteres`,
  })
  q!: string;

  /** Máximo de resultados: {@link SEARCH_DEFAULT_LIMIT} por defecto y {@link SEARCH_MAX_LIMIT} como máximo. */
  @IsOptional()
  @ToInteger()
  @IsIntegerInRange(1, SEARCH_MAX_LIMIT, {
    message: `limit debe ser un número entero entre 1 y ${SEARCH_MAX_LIMIT}`,
  })
  limit?: number;
}
