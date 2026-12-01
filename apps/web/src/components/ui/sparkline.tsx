import { formatNumber } from '@/lib/format';
import { buildSparklineGeometry } from '@/lib/sparkline';
import { TREND_TEXT_CLASS, getTrend, type Trend } from '@/lib/trend';
import { cx } from './cx';

export interface SparklineProps {
  /** Serie de valores de antiguo a reciente (por ejemplo, `OverviewItem.sparkline`). */
  values: readonly number[];
  /**
   * Dirección que decide el color. Por defecto sale de comparar el último valor con el primero.
   */
  trend?: Trend;
  /** Rellena el área bajo la línea con un tinte suave. */
  area?: boolean;
  /**
   * Resumen para lectores de pantalla. Por defecto se genera ("Últimas 30 sesiones: de 100 a 110").
   */
  summary?: string;
  /** Tamaño: la gráfica se adapta al contenedor con las clases de `className` (`w-24 h-8`). */
  className?: string;
}

/** Ancho y alto del lienzo interno: solo fijan la proporción; el tamaño real lo da CSS. */
const WIDTH = 100;
const HEIGHT = 32;

function defaultSummary(values: readonly number[]): string {
  const data = values.filter((value) => Number.isFinite(value));
  const first = data[0];
  const last = data[data.length - 1];
  if (first === undefined || last === undefined || data.length < 2) return 'Sin datos suficientes';
  return `Últimas ${data.length} sesiones: de ${formatNumber(first)} a ${formatNumber(last)}`;
}

/**
 * Minigráfica (sparkline) en SVG. Se adapta al tamaño del contenedor (`className="h-8 w-24"`), no
 * deforma el grosor del trazo y se colorea según la tendencia (verde si sube, rojo si baja). El
 * dibujo es decorativo (`aria-hidden`); lo que leen los lectores de pantalla es el resumen.
 */
export function Sparkline({ values, trend, area = false, summary, className }: SparklineProps) {
  const geometry = buildSparklineGeometry(values, { width: WIDTH, height: HEIGHT, padding: 2 });
  const data = values.filter((value) => Number.isFinite(value));
  const direction = trend ?? getTrend(geometry ? (data.at(-1) ?? 0) - (data[0] ?? 0) : 0);

  return (
    // `relative`: ancla el resumen `sr-only` (posición absoluta) a este elemento.
    <span
      className={cx('relative inline-block align-middle', TREND_TEXT_CLASS[direction], className)}
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
        className="block h-full w-full overflow-visible"
      >
        {geometry ? (
          <>
            {area && <path d={geometry.area} fill="currentColor" opacity="0.12" stroke="none" />}
            <path
              d={geometry.line}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </>
        ) : (
          <line
            x1="2"
            x2={WIDTH - 2}
            y1={HEIGHT / 2}
            y2={HEIGHT / 2}
            stroke="currentColor"
            strokeWidth="1"
            strokeDasharray="3 3"
            opacity="0.5"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <span className="sr-only">{summary ?? defaultSummary(values)}</span>
    </span>
  );
}
