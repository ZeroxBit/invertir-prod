import type { InstrumentType } from './market';
import type { OverviewItem } from './markets';

/**
 * Contratos de los favoritos (Fase 3B). Proyecto local y de un solo usuario: los favoritos se
 * guardan sin usuario. Un favorito pasa a seguirse automáticamente, y la API avisa al worker de
 * cada cambio por Redis pub/sub.
 */

/** Número máximo de favoritos. Acota el gasto de créditos del proveedor de datos. */
export const MAX_FAVORITES = 30;

/** Tipos de instrumento que se pueden marcar como favoritos: acciones y ETF (también los irlandeses). */
export const FAVORITABLE_TYPES = ['stock', 'etf'] as const satisfies readonly InstrumentType[];

/** Tipo de instrumento que se puede marcar como favorito. */
export type FavoritableType = (typeof FAVORITABLE_TYPES)[number];

/**
 * Indica si un instrumento de ese tipo se puede marcar como favorito (solo acciones y ETF; las
 * divisas, las criptomonedas, los índices, etc. no).
 */
export function isFavoritable(type: InstrumentType): type is FavoritableType {
  return (FAVORITABLE_TYPES as readonly InstrumentType[]).includes(type);
}

/**
 * Canal de Redis pub/sub por el que la API avisa al worker de los cambios en los favoritos. El
 * mensaje es un {@link FavoritesEvent} en JSON.
 */
export const FAVORITES_CHANNEL = 'favorites';

/**
 * Clave de Redis donde el worker publica su intervalo actual de sondeo de cotizaciones, en
 * segundos. Es adaptativo (crece con el número de símbolos seguidos); la API lo lee para
 * mostrarlo en la web.
 */
export const WORKER_QUOTE_INTERVAL_KEY = 'worker:quote-interval-seconds';

/** Qué cambió en los favoritos. */
export type FavoritesAction = 'added' | 'removed' | 'reordered';

/** Mensaje que la API publica en {@link FAVORITES_CHANNEL} tras cada cambio en los favoritos. */
export interface FavoritesEvent {
  /** Qué pasó: se añadió un favorito, se quitó o se reordenó la lista. */
  action: FavoritesAction;
  /** Símbolo afectado. Está en `added` y `removed`; en `reordered` no. */
  symbol?: string;
  /** Momento del cambio, en formato ISO 8601. */
  at: string;
}

/** Un favorito de la portada: el elemento de mercado con su lugar en la lista. */
export interface FavoriteItem extends OverviewItem {
  /** Posición en la lista; de menor a mayor es el orden en que se muestran en la portada. */
  position: number;
  /** Momento en que se marcó como favorito, en formato ISO 8601. */
  addedAt: string;
}

/** Respuesta de `GET /favorites`. */
export interface FavoritesResponse {
  /** Favoritos en el orden de la portada (por `position`). */
  items: FavoriteItem[];
  /** Máximo de favoritos permitido ({@link MAX_FAVORITES}). */
  max: number;
  /**
   * Intervalo actual de sondeo de cotizaciones del worker, en segundos, o `null` si el worker
   * todavía no lo ha publicado (ver {@link WORKER_QUOTE_INTERVAL_KEY}).
   */
  quoteIntervalSeconds: number | null;
}

/** Cuerpo de la petición para reordenar los favoritos. */
export interface ReorderFavoritesPayload {
  /** Todos los símbolos favoritos, en el orden deseado. */
  symbols: string[];
}
