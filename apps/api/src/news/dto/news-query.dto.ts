import {
  NEWS_FEED_CATEGORIES,
  NEWS_MAX_LIMIT,
  type NewsFeedCategory,
  type NewsQuery,
} from '@invertir/shared';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { MAX_CURSOR_LENGTH } from '../../common/cursor';
import { IsIntegerInRange, ToInteger } from '../../instruments/dto/validators';

/** Mensaje del 400 con una `category` que no es una de las generales. */
export const CATEGORY_ERROR = `category debe ser una de: ${NEWS_FEED_CATEGORIES.join(', ')}`;

/** Mensaje del 400 con un `limit` fuera de rango. */
export const LIMIT_ERROR = `limit debe ser un número entero entre 1 y ${NEWS_MAX_LIMIT}`;

/** Mensaje del 400 con un `cursor` que no es texto o es demasiado largo. */
export const CURSOR_ERROR = 'cursor no es válido';

/** Parámetros de paginación de las dos rutas de noticias. */
export class NewsPageQueryDto {
  /** Cursor opaco de la página siguiente. Su validez la comprueba el servicio. */
  @IsOptional()
  @IsString({ message: CURSOR_ERROR })
  @MaxLength(MAX_CURSOR_LENGTH, { message: CURSOR_ERROR })
  cursor?: string;

  /** Noticias por página: por defecto `NEWS_DEFAULT_LIMIT`, como máximo `NEWS_MAX_LIMIT`. */
  @IsOptional()
  @ToInteger()
  @IsIntegerInRange(1, NEWS_MAX_LIMIT, { message: LIMIT_ERROR })
  limit?: number;
}

/** Parámetros de consulta de `GET /news`. */
export class NewsQueryDto extends NewsPageQueryDto implements NewsQuery {
  /** Solo las noticias de esta categoría general. Sin ella, las cuatro. */
  @IsOptional()
  @IsIn(NEWS_FEED_CATEGORIES, { message: CATEGORY_ERROR })
  category?: NewsFeedCategory;
}

/** Parámetros de consulta de `GET /instruments/:symbol/news`. */
export class InstrumentNewsQueryDto extends NewsPageQueryDto {}
