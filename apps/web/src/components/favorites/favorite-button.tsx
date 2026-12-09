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
  /**
   * Cómo se pinta. `icon` (por defecto) es solo la estrella, con un área táctil de 32 px, para las
   * tablas. `action` es un botón con texto ("Añadir a favoritos" / "En favoritos") y el mismo
   * estilo que "Crear alerta" y "Añadir al portafolio", para la fila de acciones de la ficha.
   */
  variant?: 'icon' | 'action';
  className?: string;
}

/** Los dos botones llevan el mismo estilo que "Crear alerta" y "Añadir al portafolio". */
const ACTION_BUTTON =
  'inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Botón para marcar o quitar un favorito (acciones y ETF), en forma de estrella sola o de botón
 * con texto ({@link FavoriteButtonProps.variant}). Solo se pinta para acciones y ETF, y solo si hay
 * proveedor de favoritos. Las dos formas comparten la misma lógica: el mismo estado del almacén
 * (cambio optimista, vuelta atrás si la API falla), el mismo máximo y la misma carga.
 *
 * - `aria-pressed` siempre. La estrella sola lleva `aria-label` "Añadir AAPL a favoritos" / "Quitar
 *   AAPL de favoritos"; el botón con texto se nombra por su texto ("Añadir a favoritos" / "En
 *   favoritos") y, si es favorito, lleva el título "Quitar de favoritos".
 * - Con el máximo alcanzado y sin ser favorito va deshabilitado y explica "Máximo 30 favoritos"
 *   (visible junto al botón con texto, y en `title` y para lectores de pantalla en los dos).
 * - Mientras se carga la lista por primera vez va deshabilitado.
 */
export function FavoriteButton({
  symbol,
  type,
  item,
  variant = 'icon',
  className,
}: FavoriteButtonProps) {
  const { available, favorite, full, loading, max, toggle } = useFavoriteState(symbol);
  const hintId = useId();

  if (!available || !isFavoritable(type)) return null;

  const blocked = full && !favorite;
  const limitText = `Máximo ${max} favoritos`;
  const action = variant === 'action';

  return (
    <span
      className={cx(
        'inline-flex items-center',
        action ? 'flex-wrap gap-x-2 gap-y-1' : 'gap-2',
        className,
      )}
    >
      <button
        type="button"
        aria-pressed={favorite}
        aria-label={
          action
            ? undefined
            : favorite
              ? `Quitar ${symbol} de favoritos`
              : `Añadir ${symbol} a favoritos`
        }
        aria-describedby={blocked ? hintId : undefined}
        title={
          blocked
            ? limitText
            : favorite
              ? 'Quitar de favoritos'
              : action
                ? undefined
                : 'Añadir a favoritos'
        }
        disabled={blocked || loading}
        onClick={() => toggle(item)}
        data-favorite={favorite}
        className={
          action
            ? ACTION_BUTTON
            : cx(
                'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors',
                'disabled:cursor-not-allowed disabled:opacity-50',
                favorite
                  ? 'text-accent hover:bg-accent/10'
                  : 'text-muted-foreground hover:bg-surface-muted hover:text-accent',
              )
        }
      >
        <StarIcon
          filled={favorite}
          width={action ? 16 : 18}
          height={action ? 16 : 18}
          className={action && favorite ? 'text-accent' : undefined}
        />
        {action && (favorite ? 'En favoritos' : 'Añadir a favoritos')}
      </button>
      {blocked && (
        <span id={hintId} className={action ? 'text-sm text-muted-foreground' : 'sr-only'}>
          {limitText}
        </span>
      )}
    </span>
  );
}
