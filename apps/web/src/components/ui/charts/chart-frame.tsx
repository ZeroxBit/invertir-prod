'use client';

import { useId, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { cx } from '../cx';
import { indexAtPosition, linearScale, labelStep, type NiceScale } from './scales';
import { useElementWidth } from './use-element-width';

/** Una serie de un gráfico: un valor por categoría; `null` es un hueco (nunca un cero). */
export interface ChartSeries {
  key: string;
  /** Nombre en la leyenda, el tooltip y la tabla alternativa. */
  label: string;
  values: ReadonlyArray<number | null>;
  /** Color CSS (por ejemplo, `var(--positive)`); por defecto uno de la paleta. */
  color?: string;
}

export interface BaseChartProps {
  /** Título del gráfico: es su nombre accesible. */
  title: string;
  /** Etiqueta de cada categoría del eje X (de izquierda a derecha, normalmente de antiguo a reciente). */
  categories: readonly string[];
  series: readonly ChartSeries[];
  /** Escribe un valor en las marcas del eje (formato compacto). */
  formatValue: (value: number) => string;
  /** Escribe un valor en el tooltip y en la tabla alternativa; por defecto, `formatValue`. */
  formatDetail?: (value: number) => string;
  /** Unidad del eje, como "Millones de USD" (se escribe sobre el gráfico). */
  unitLabel?: string;
  /** Alto del dibujo en píxeles (por defecto 260). */
  height?: number;
  className?: string;
}

/** Paleta por defecto, con los tokens de color del tema (claro y oscuro). */
export const SERIES_COLORS = [
  'var(--accent)',
  'var(--positive)',
  'var(--warning)',
  'var(--negative)',
  'var(--muted-foreground)',
] as const;

export function seriesColor(series: ChartSeries, index: number): string {
  return series.color ?? SERIES_COLORS[index % SERIES_COLORS.length] ?? SERIES_COLORS[0];
}

/** Medidas del dibujo y funciones para colocar cosas en él. */
export interface ChartLayout {
  width: number;
  height: number;
  left: number;
  top: number;
  innerWidth: number;
  innerHeight: number;
  /** Ancho de la franja de cada categoría. */
  band: number;
  /** Posición Y de un valor. */
  y: (value: number) => number;
  /** Posición X del centro de una categoría. */
  xCenter: (index: number) => number;
  /** Categoría activa (bajo el ratón o elegida con el teclado), o `null`. */
  activeIndex: number | null;
}

interface ChartFrameProps extends BaseChartProps {
  scale: NiceScale;
  /** Dibuja las series dentro del SVG. */
  children: (layout: ChartLayout) => ReactNode;
}

const DEFAULT_HEIGHT = 260;
const FALLBACK_WIDTH = 640;
const TOP = 12;
const BOTTOM = 28;
const RIGHT = 10;
const CHAR_WIDTH = 6.4;

/**
 * Marco común de los gráficos: ejes y rejilla, leyenda, tooltip, navegación con el teclado y una
 * alternativa textual (una tabla solo para lectores de pantalla). Mide su ancho para que el texto
 * del eje no se encoja en el móvil.
 *
 * Accesibilidad:
 * - el dibujo es decorativo (`aria-hidden`) y los datos van en una tabla dentro de un contenedor
 *   `sr-only`, con título;
 * - el contenedor es enfocable: ← → (o Inicio y Fin) recorren los periodos, Escape lo suelta, y el
 *   periodo activo se anuncia en una región `aria-live`;
 * - con el ratón (o el dedo), el tooltip sigue al puntero.
 */
export function ChartFrame({
  title,
  categories,
  series,
  formatValue,
  formatDetail = formatValue,
  unitLabel,
  height = DEFAULT_HEIGHT,
  className,
  scale,
  children,
}: ChartFrameProps) {
  const [wrapperRef, width] = useElementWidth<HTMLDivElement>(FALLBACK_WIDTH);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const tooltipId = useId();
  const count = categories.length;

  const tickLabels = scale.ticks.map(formatValue);
  const left = Math.max(
    40,
    Math.ceil(Math.max(...tickLabels.map((label) => label.length), 1) * CHAR_WIDTH) + 14,
  );
  const innerWidth = Math.max(10, width - left - RIGHT);
  const innerHeight = height - TOP - BOTTOM;
  const band = count > 0 ? innerWidth / count : innerWidth;
  const y = linearScale([scale.min, scale.max], [TOP + innerHeight, TOP]);
  const xCenter = (index: number) => left + band * (index + 0.5);
  const widest = Math.max(...categories.map((label) => label.length), 1);
  const step = labelStep(count, innerWidth, widest * CHAR_WIDTH);

  const layout: ChartLayout = {
    width,
    height,
    left,
    top: TOP,
    innerWidth,
    innerHeight,
    band,
    y,
    xCenter,
    activeIndex,
  };

  function move(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    setActiveIndex(indexAtPosition(event.clientX - rect.left, left, innerWidth, count));
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (count === 0) return;
    const last = count - 1;
    let next: number | null | undefined;
    switch (event.key) {
      case 'ArrowRight':
        next = activeIndex === null ? last : Math.min(last, activeIndex + 1);
        break;
      case 'ArrowLeft':
        next = activeIndex === null ? last : Math.max(0, activeIndex - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      case 'Escape':
        next = null;
        break;
      default:
        return;
    }
    event.preventDefault();
    setActiveIndex(next ?? null);
  }

  const detailLines = (index: number) =>
    series.map((item) => {
      const value = item.values[index];
      return {
        key: item.key,
        label: item.label,
        color: seriesColor(item, series.indexOf(item)),
        text: typeof value === 'number' ? formatDetail(value) : 'Sin dato',
      };
    });

  const active = activeIndex !== null && activeIndex < count ? activeIndex : null;
  const tooltipWidth = 200;
  const tooltipLeft =
    active === null
      ? 0
      : Math.min(
          Math.max(xCenter(active) - tooltipWidth / 2, 0),
          Math.max(0, width - tooltipWidth),
        );

  return (
    <figure className={cx('relative space-y-2', className)} data-chart="">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-semibold">{title}</span>
        {unitLabel && <span className="text-xs text-muted-foreground">{unitLabel}</span>}
      </figcaption>

      <div
        ref={wrapperRef}
        role="group"
        tabIndex={0}
        aria-label={`${title}. Con las flechas izquierda y derecha recorres los periodos.`}
        aria-describedby={active === null ? undefined : tooltipId}
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setActiveIndex(null)}
        onKeyDown={handleKey}
        onBlur={() => setActiveIndex(null)}
        className="relative touch-pan-y rounded-md"
      >
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
          focusable="false"
          className="block max-w-full"
        >
          {/* Rejilla y marcas del eje Y (el cero, más marcado). */}
          {scale.ticks.map((tick, index) => (
            <g key={tick}>
              <line
                x1={left}
                x2={left + innerWidth}
                y1={y(tick)}
                y2={y(tick)}
                strokeWidth={tick === 0 ? 1.25 : 1}
                className={tick === 0 ? 'stroke-muted-foreground' : 'stroke-border'}
                strokeDasharray={tick === 0 ? undefined : '3 3'}
              />
              <text
                x={left - 8}
                y={y(tick)}
                dy="0.32em"
                textAnchor="end"
                className="fill-muted-foreground text-[11px]"
              >
                {tickLabels[index]}
              </text>
            </g>
          ))}

          {/* Etiquetas del eje X: se cuentan desde el último periodo (siempre rotulado), así
              ninguna queda pegada a él. */}
          {categories.map((label, index) =>
            (count - 1 - index) % step === 0 ? (
              <text
                key={`${label}-${index}`}
                x={xCenter(index)}
                y={TOP + innerHeight + 18}
                textAnchor="middle"
                className="fill-muted-foreground text-[11px]"
              >
                {label}
              </text>
            ) : null,
          )}

          {active !== null && (
            <rect
              x={left + band * active}
              y={TOP}
              width={band}
              height={innerHeight}
              className="fill-surface-muted"
              opacity={0.7}
            />
          )}

          {children(layout)}
        </svg>

        {active !== null && (
          <div
            id={tooltipId}
            aria-hidden="true"
            className="pointer-events-none absolute top-1 z-10 rounded-md border bg-surface px-3 py-2 text-xs shadow-md"
            style={{ left: tooltipLeft, width: tooltipWidth }}
          >
            <p className="mb-1 font-semibold text-foreground">{categories[active]}</p>
            <ul className="space-y-0.5">
              {detailLines(active).map((line) => (
                <li key={line.key} className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-sm"
                      style={{ background: line.color }}
                    />
                    <span className="truncate">{line.label}</span>
                  </span>
                  <span className="tabular font-medium text-foreground">{line.text}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Anuncia el periodo activo a los lectores de pantalla. */}
      <p aria-live="polite" className="sr-only">
        {active === null
          ? ''
          : `${categories[active]}: ${detailLines(active)
              .map((line) => `${line.label} ${line.text}`)
              .join('; ')}`}
      </p>

      {/* Leyenda: el color siempre va con el nombre de la serie. */}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {series.map((item, index) => (
          <li key={item.key} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2.5 rounded-sm"
              style={{ background: seriesColor(item, index) }}
            />
            {item.label}
          </li>
        ))}
      </ul>

      {/* Alternativa textual: los mismos datos en una tabla, solo para lectores de pantalla. La tabla va
          dentro de un contenedor `sr-only`: una tabla con `sr-only` directamente ignora el ancho de 1 px y
          ensancharía la página en el móvil. */}
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">Periodo</th>
              {series.map((item) => (
                <th key={item.key} scope="col">
                  {item.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {categories.map((label, index) => (
              <tr key={`${label}-${index}`}>
                <th scope="row">{label}</th>
                {series.map((item) => {
                  const value = item.values[index];
                  return (
                    <td key={item.key}>
                      {typeof value === 'number' ? formatDetail(value) : 'Sin dato'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
