import { formatChange, formatPercent, NO_VALUE, type ChangeFormatOptions } from '@/lib/format';
import { TREND_LABEL, TREND_TEXT_CLASS, getTrend } from '@/lib/trend';
import { cx } from './cx';

export interface PriceChangeProps extends Pick<ChangeFormatOptions, 'price' | 'symbol' | 'type'> {
  /** Cambio absoluto (`Quote.change`). */
  change?: number | null;
  /** Cambio porcentual, ya en porcentaje (`Quote.changePercent`, `0.66` es 0.66 %). */
  changePercent?: number | null;
  /** Qué mostrar: ambos (por defecto), solo el cambio absoluto o solo el porcentaje. */
  show?: 'both' | 'change' | 'percent';
  /** Muestra la flecha (por defecto sí). */
  arrow?: boolean;
  className?: string;
}

function Arrow({ trend }: { trend: 'up' | 'down' | 'flat' }) {
  return (
    <svg
      viewBox="0 0 10 10"
      width="9"
      height="9"
      aria-hidden="true"
      focusable="false"
      className="shrink-0 fill-current"
    >
      {trend === 'up' && <path d="M5 1.5 9 8H1z" />}
      {trend === 'down' && <path d="M5 8.5 1 2h8z" />}
      {trend === 'flat' && <rect x="1" y="4" width="8" height="2" rx="1" />}
    </svg>
  );
}

/**
 * Cambio y porcentaje de un precio: verde con flecha hacia arriba si sube, rojo con flecha hacia
 * abajo si baja y gris si no cambia. El color no es la única señal: lleva la flecha, el signo y un
 * texto oculto para lectores de pantalla ("Sube" / "Baja" / "Sin cambios").
 *
 * La dirección sale del porcentaje si existe y, si no, del cambio absoluto.
 */
export function PriceChange({
  change,
  changePercent,
  price,
  symbol,
  type,
  show = 'both',
  arrow = true,
  className,
}: PriceChangeProps) {
  const trend = getTrend(changePercent ?? change);
  const hasValue = typeof (changePercent ?? change) === 'number';

  const parts: string[] = [];
  if (show !== 'percent') parts.push(formatChange(change, { price, symbol, type }));
  if (show !== 'change') {
    const percent = formatPercent(changePercent);
    parts.push(show === 'both' && percent !== NO_VALUE ? `(${percent})` : percent);
  }

  return (
    <span
      className={cx(
        // `relative`: ancla el texto `sr-only` (posición absoluta) a este elemento.
        'tabular relative inline-flex items-center gap-1 whitespace-nowrap',
        TREND_TEXT_CLASS[trend],
        className,
      )}
      data-trend={trend}
    >
      {arrow && hasValue && <Arrow trend={trend} />}
      {hasValue && <span className="sr-only">{TREND_LABEL[trend]}: </span>}
      <span>{parts.join(' ')}</span>
    </span>
  );
}
