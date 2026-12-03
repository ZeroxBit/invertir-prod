'use client';

import { isFavoritable, type InstrumentType, type OverviewItem } from '@invertir/shared';
import { useId } from 'react';
import { cx } from '@/components/ui';
import { useFavoriteState } from '@/lib/favorites';
import { StarIcon } from './star-icon';

export interface FavoriteButtonProps {
  symbol: string;
  /** Tipo del instrumento: solo las acciones y los ETF se pueden marcar; con otro tipo no se pinta. */
  type: InstrumentType;
  /**
   * Datos del instrumento que ya tiene la pantalla: permiten mostrarlo en "Mis favoritos" en
   * cuanto se marca, sin esperar a la API.
   */
  item?: OverviewItem;
  /** `sm` para tablas (área táctil de 32 px) y `md` para la cabecera de la ficha (40 px). */
  size?: 'sm' | 'md';
  className?: string;
}

const BOX = { sm: 'size-8', md: 'size-10' } as const;
const ICON = { sm: 18, md: 22 } as const;

/**
 * Estrella para marcar o quitar un favorito. Solo se pinta para acciones y ETF, y solo si hay
 * proveedor de favoritos.
 *
 * - `aria-pressed` y `aria-label` "Añadir AAPL a favoritos" / "Quitar AAPL de favoritos".
 * - Con el máximo alcanzado y sin ser favorito va deshabilitada y explica "Máximo 30 favoritos"
 *   (visible junto a la estrella en `md`, y en `title` y para lectores de pantalla en todos).
 * - Mientras se carga la lista por primera vez va deshabilitada.
 */
export function FavoriteButton({
  symbol,
  type,
  item,
  size = 'sm',
  className,
}: FavoriteButtonProps) {
  const { available, favorite, full, loading, max, toggle } = useFavoriteState(symbol);
  const hintId = useId();

  if (!available || !isFavoritable(type)) return null;

  const blocked = full && !favorite;
  const limitText = `Máximo ${max} favoritos`;

  return (
    <span className={cx('inline-flex items-center gap-2', className)}>
      <button
        type="button"
        aria-pressed={favorite}
        aria-label={favorite ? `Quitar ${symbol} de favoritos` : `Añadir ${symbol} a favoritos`}
        aria-describedby={blocked ? hintId : undefined}
        title={blocked ? limitText : favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
        disabled={blocked || loading}
        onClick={() => toggle(item)}
        data-favorite={favorite}
        className={cx(
          'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors',
          'disabled:cursor-not-allowed disabled:opacity-50',
          BOX[size],
          favorite
            ? 'text-accent hover:bg-accent/10'
            : 'text-muted-foreground hover:bg-surface-muted hover:text-accent',
        )}
      >
        <StarIcon filled={favorite} width={ICON[size]} height={ICON[size]} />
      </button>
      {blocked && (
        <span id={hintId} className={size === 'md' ? 'text-sm text-muted-foreground' : 'sr-only'}>
          {limitText}
        </span>
      )}
    </span>
  );
}
