import { SIGNAL_LABELS, type SignalTally } from '@invertir/shared';
import { cx } from '@/components/ui';
import { GAUGE_ZONES, ZONE_OPACITY, arcPath, needleAngle } from './lib/gauge';
import { describeGauge, describeTally } from './lib/format';
import { SIGNAL_TEXT_CLASS, isStrongSignal } from './lib/signals';

export interface GaugeProps {
  /** Título del velocímetro ("Resumen", "Medias móviles", "Osciladores"). */
  title: string;
  /** Señal y recuento a mostrar; `null` si no hay datos. */
  tally: SignalTally | null;
  /** `lg` para el resumen global; `sm` para los de medias móviles y osciladores. */
  size?: 'lg' | 'sm';
}

/** Geometría del SVG: un semicírculo de radio 78 centrado en (100, 100). */
const CENTER = 100;
const RADIUS = 78;
const STROKE = 18;
const NEEDLE_LENGTH = 60;
/** Hueco entre zonas, en grados a cada lado de la unión. */
const GAP = 1;

const ZONE_STROKE_CLASS = {
  strong_sell: 'stroke-negative',
  sell: 'stroke-negative',
  neutral: 'stroke-muted-foreground',
  buy: 'stroke-positive',
  strong_buy: 'stroke-positive',
} as const;

/**
 * Velocímetro de señales: un semicírculo con 5 zonas (de "Venta fuerte" a "Compra fuerte") y una
 * aguja en la puntuación (de -1 a 1). Compra va en verde, venta en rojo y neutral apagado, con más
 * intensidad en las zonas "fuertes". El color nunca va solo: debajo se escribe la señal y el
 * recuento de compras, ventas y neutrales.
 *
 * El dibujo lleva un texto accesible completo (`role="img"`) y el texto visible queda oculto a los
 * lectores de pantalla para no leerlo dos veces. La aguja se mueve con una transición CSS cuando la
 * puntuación cambia (por ejemplo, al refrescar la página) y no se anima si el usuario prefiere
 * menos movimiento.
 */
export function Gauge({ title, tally, size = 'sm' }: GaugeProps) {
  const large = size === 'lg';
  const angle = tally ? needleAngle(tally.score) : 0;

  return (
    <div
      className={cx(
        'mx-auto flex w-full flex-col items-center gap-2 text-center',
        large ? 'max-w-sm' : 'max-w-[15rem]',
      )}
      data-gauge={size}
    >
      <h3 className={cx('font-semibold', large ? 'text-base' : 'text-sm')}>{title}</h3>

      <svg
        viewBox="0 0 200 112"
        role="img"
        aria-label={describeGauge(title, tally)}
        className="w-full overflow-visible text-foreground"
      >
        {GAUGE_ZONES.map((zone) => (
          <path
            key={zone.signal}
            d={arcPath(CENTER, CENTER, RADIUS, zone.from * 90 + GAP, zone.to * 90 - GAP)}
            fill="none"
            strokeWidth={STROKE}
            className={ZONE_STROKE_CLASS[zone.signal]}
            opacity={tally ? ZONE_OPACITY[zone.signal] : 0.2}
            data-zone={zone.signal}
          />
        ))}
        {tally && (
          <g
            data-needle={angle}
            className="transition-transform duration-700 ease-out motion-reduce:transition-none"
            style={{ transform: `rotate(${angle}deg)`, transformOrigin: `${CENTER}px ${CENTER}px` }}
          >
            <line
              x1={CENTER}
              y1={CENTER}
              x2={CENTER}
              y2={CENTER - NEEDLE_LENGTH}
              stroke="currentColor"
              strokeWidth={3}
              strokeLinecap="round"
            />
          </g>
        )}
        <circle cx={CENTER} cy={CENTER} r={6} fill="currentColor" opacity={tally ? 1 : 0.3} />
      </svg>

      <div aria-hidden="true" className="space-y-0.5">
        {tally ? (
          <>
            <p
              className={cx(
                'font-bold',
                large ? 'text-2xl' : 'text-lg',
                SIGNAL_TEXT_CLASS[tally.signal],
                !isStrongSignal(tally.signal) && 'font-semibold',
              )}
            >
              {SIGNAL_LABELS[tally.signal]}
            </p>
            <p className={cx('tabular text-muted-foreground', large ? 'text-sm' : 'text-xs')}>
              {describeTally(tally)}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Sin datos suficientes</p>
        )}
      </div>

      {large && (
        <p aria-hidden="true" className="flex w-full justify-between text-xs text-muted-foreground">
          <span>{SIGNAL_LABELS.strong_sell}</span>
          <span>{SIGNAL_LABELS.strong_buy}</span>
        </p>
      )}
    </div>
  );
}
