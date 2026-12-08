'use client';

import { ChartFrame, seriesColor, type BaseChartProps, type ChartLayout } from './chart-frame';
import { definedRuns, niceScale } from './scales';

export type LineChartProps = BaseChartProps;

/**
 * Gráfico de líneas en SVG, adaptable al ancho del contenedor. Cada serie es una línea con un
 * punto por periodo; un valor `null` corta la línea (un hueco, nunca un cero) y un punto aislado
 * se dibuja solo. Incluye el cero en el eje, tooltip con el ratón y con el teclado, leyenda y una
 * alternativa textual (ver {@link ChartFrame}).
 */
export function LineChart(props: LineChartProps) {
  const { series, categories } = props;

  let min = 0;
  let max = 0;
  for (const item of series) {
    for (const value of item.values) {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      max = Math.max(max, value);
      min = Math.min(min, value);
    }
  }
  const scale = niceScale(min, max);

  function lines({ y, xCenter, activeIndex, top, innerHeight }: ChartLayout) {
    return (
      <>
        {activeIndex !== null && (
          <line
            x1={xCenter(activeIndex)}
            x2={xCenter(activeIndex)}
            y1={top}
            y2={top + innerHeight}
            strokeWidth={1}
            className="stroke-muted-foreground"
            strokeDasharray="2 3"
          />
        )}
        {series.map((item, seriesIndex) => {
          const color = seriesColor(item, seriesIndex);
          return (
            <g key={item.key} data-series={item.key}>
              {definedRuns(item.values).map((run) =>
                run.length > 1 ? (
                  <path
                    key={run[0]?.index}
                    d={run
                      .map(
                        (point, i) =>
                          `${i === 0 ? 'M' : 'L'}${Math.round(xCenter(point.index) * 100) / 100} ${Math.round(y(point.value) * 100) / 100}`,
                      )
                      .join(' ')}
                    fill="none"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{ stroke: color }}
                  />
                ) : null,
              )}
              {item.values.map((value, index) =>
                typeof value === 'number' && Number.isFinite(value) ? (
                  <circle
                    key={index}
                    cx={xCenter(index)}
                    cy={y(value)}
                    r={activeIndex === index ? 4.5 : 3}
                    className="stroke-surface"
                    strokeWidth={1.5}
                    style={{ fill: color }}
                    data-category={categories[index]}
                    data-value={value}
                  />
                ) : null,
              )}
            </g>
          );
        })}
      </>
    );
  }

  return (
    <ChartFrame {...props} scale={scale}>
      {lines}
    </ChartFrame>
  );
}
