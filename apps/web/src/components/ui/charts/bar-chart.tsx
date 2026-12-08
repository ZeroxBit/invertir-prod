'use client';

import { ChartFrame, seriesColor, type BaseChartProps, type ChartLayout } from './chart-frame';
import { niceScale, stackExtent } from './scales';

export interface BarChartProps extends BaseChartProps {
  /** Apila las series en una sola barra por categoría (en vez de agruparlas una al lado de otra). */
  stacked?: boolean;
}

const MAX_BAR = 44;

/**
 * Gráfico de barras en SVG, adaptable al ancho del contenedor. Agrupa las series una junto a otra
 * (o las apila con `stacked`), admite valores negativos (barras hacia abajo desde el cero) y deja
 * un hueco donde el valor es `null`: nunca lo dibuja como cero. Lleva tooltip con el ratón y con el
 * teclado, leyenda y una alternativa textual (ver {@link ChartFrame}).
 */
export function BarChart({ stacked = false, ...props }: BarChartProps) {
  const { series, categories } = props;

  // Dominio: el mayor y el menor valor (o suma, si se apilan) de todas las categorías.
  let min = 0;
  let max = 0;
  for (let index = 0; index < categories.length; index += 1) {
    const values = series.map((item) => item.values[index] ?? null);
    if (stacked) {
      const { positive, negative } = stackExtent(values);
      max = Math.max(max, positive);
      min = Math.min(min, negative);
    } else {
      for (const value of values) {
        if (typeof value !== 'number' || !Number.isFinite(value)) continue;
        max = Math.max(max, value);
        min = Math.min(min, value);
      }
    }
  }
  const scale = niceScale(min, max);

  function bars({ band, y, xCenter }: ChartLayout) {
    const slot = Math.min(band * 0.72, stacked ? MAX_BAR : MAX_BAR * series.length);
    const barWidth = stacked ? slot : slot / Math.max(1, series.length);

    return categories.flatMap((category, index) => {
      const center = xCenter(index);
      let up = 0;
      let down = 0;
      return series.flatMap((item, seriesIndex) => {
        const value = item.values[index];
        if (typeof value !== 'number' || !Number.isFinite(value)) return [];

        let from = 0;
        let to = value;
        if (stacked) {
          if (value >= 0) {
            from = up;
            to = up + value;
            up = to;
          } else {
            from = down;
            to = down + value;
            down = to;
          }
        }
        const top = Math.min(y(from), y(to));
        const height = Math.max(Math.abs(y(from) - y(to)), 1);
        const x = stacked ? center - slot / 2 : center - slot / 2 + seriesIndex * barWidth;
        return [
          <rect
            key={`${item.key}-${index}`}
            x={x + (stacked ? 0 : 1)}
            y={top}
            width={Math.max(barWidth - (stacked ? 0 : 2), 1)}
            height={height}
            rx={2}
            style={{ fill: seriesColor(item, seriesIndex) }}
            data-series={item.key}
            data-category={category}
            data-value={value}
          />,
        ];
      });
    });
  }

  return (
    <ChartFrame {...props} scale={scale}>
      {bars}
    </ChartFrame>
  );
}
