import { MAX_FAVORITES, normalizeSymbol, type ReorderFavoritesPayload } from '@invertir/shared';
import { Transform } from 'class-transformer';

import { IsSymbolList } from '../../instruments/dto/validators';

/** Cuerpo de `PUT /favorites/order`: todos los favoritos, en el orden deseado. */
export class ReorderFavoritesDto implements ReorderFavoritesPayload {
  /** Símbolos de los favoritos. Se normalizan (mayúsculas y sin espacios) antes de validarlos. */
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((item: unknown) => (typeof item === 'string' ? normalizeSymbol(item) : item))
      : value,
  )
  @IsSymbolList(MAX_FAVORITES)
  symbols!: string[];
}
