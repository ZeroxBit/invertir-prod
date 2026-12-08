import { Fragment } from 'react';
import { TREND_LABEL, TREND_TEXT_CLASS, getTrend } from '@/lib/trend';
import { formatFractionPercent, formatMoney, NO_DATA } from '@/lib/portfolio/format';
import { cx } from '@/components/ui';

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

export interface GainProps {
  /** Importe en la divisa base; `null` es "Sin dato". */
  value: number | null | undefined;
  /** Fracción (`0.12` es 12 %); si falta no se escribe el porcentaje. */
  percent?: number | null;
  currency: string;
  /** `both` importe y porcentaje (por defecto), `amount` solo el importe o `percent` solo el porcentaje. */
  show?: 'both' | 'amount' | 'percent';
  /**
   * Deja que el porcentaje baje a una segunda línea cuando no cabe junto al importe (tarjetas
   * estrechas). Sin esto todo va en una línea, como en las tablas.
   */
  wrap?: boolean;
  /**
   * Pone el porcentaje debajo del importe, alineado a la derecha (celdas de tabla estrechas: ocupa
   * menos ancho que importe y porcentaje en una línea).
   */
  stack?: boolean;
  className?: string;
}

/**
 * Ganancia o pérdida: importe y porcentaje CON SIGNO, en verde o rojo y con flecha. El color no es
 * la única señal: lleva el signo, la flecha y un texto oculto ("Sube" / "Baja"). Sin dato escribe
 * "Sin dato" y no un cero.
 */
export function Gain({
  value,
  percent,
  currency,
  show = 'both',
  wrap = false,
  stack = false,
  className,
}: GainProps) {
  const reference = show === 'percent' ? percent : value;
  if (typeof reference !== 'number' || !Number.isFinite(reference)) {
    return <span className={cx('text-muted-foreground', className)}>{NO_DATA}</span>;
  }
  const trend = getTrend(reference);
  const parts: string[] = [];
  if (show !== 'percent') parts.push(formatMoney(value, currency, { signed: true }));
  if (show !== 'amount' && typeof percent === 'number') {
    const text = formatFractionPercent(percent, { signed: true });
    parts.push(show === 'both' ? `(${text})` : text);
  }
  return (
    <span
      className={cx(
        'tabular relative inline-flex items-baseline gap-1',
        !wrap && 'whitespace-nowrap',
        TREND_TEXT_CLASS[trend],
        className,
      )}
      data-trend={trend}
    >
      <Arrow trend={trend} />
      <span className="sr-only">{TREND_LABEL[trend]}: </span>
      {/* Cada parte es indivisible; con `wrap` el porcentaje puede pasar a la línea de abajo. */}
      <span
        className={cx(
          'min-w-0',
          wrap && 'flex flex-wrap gap-x-1',
          stack && 'flex flex-col items-end',
        )}
      >
        {parts.map((part, index) => (
          <Fragment key={index}>
            {index > 0 && ' '}
            <span className={cx('whitespace-nowrap', stack && index > 0 && 'text-xs')}>{part}</span>
          </Fragment>
        ))}
      </span>
    </span>
  );
}
