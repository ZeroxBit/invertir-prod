import type { InstrumentType } from '@invertir/shared';

import type { OverviewRow, OverviewSqlRow } from '../markets/markets.types';

/** Fila de la consulta de los favoritos: la de la portada más la posición y la fecha. */
export interface FavoriteSqlRow extends OverviewSqlRow {
  position: number;
  addedAt: Date;
}

/** Un favorito de la BD: el instrumento con su cotización y cierres, y su lugar en la lista. */
export interface FavoriteRow extends OverviewRow {
  position: number;
  addedAt: Date;
}

/** Lo que hace falta saber de un instrumento para decidir si se puede marcar como favorito. */
export interface InstrumentLookup {
  id: number;
  symbol: string;
  type: InstrumentType;
  isActive: boolean;
}

/** Resultado de añadir un favorito: se añadió, ya estaba o se alcanzó el máximo. */
export type AddOutcome = 'added' | 'exists' | 'limit';

/** Resultado de reordenar: `ok: false` con el motivo, u `ok: true` y si el orden cambió. */
export type ReorderResult = { ok: true; changed: boolean } | { ok: false; message: string };
