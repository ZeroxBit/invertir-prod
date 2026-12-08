'use client';

import {
  PORTFOLIO_RANGES,
  type PortfolioCurrency,
  type PortfolioHistoryPoint,
  type PortfolioRange,
} from '@invertir/shared';
import {
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  LineType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useTheme } from 'next-themes';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatTickMark } from '@/components/chart/lib/axis-format';
import { readChartTheme, withAlpha } from '@/components/chart/lib/colors';
import { Card, Skeleton, cx } from '@/components/ui';
import { formatSessionDate } from '@/lib/format';
import {
  hasNoNumbers,
  describeGaps,
  historyGaps,
  historyRows,
  historySegments,
  type HistoryRow,
} from '@/lib/portfolio/history';
import { NO_DATA, formatMoney } from '@/lib/portfolio/format';

export const RANGE_LABELS: Readonly<Record<PortfolioRange, string>> = {
  '1M': '1M',
  '3M': '3M',
  '6M': '6M',
  YTD: 'YTD',
  '1Y': '1A',
  '5Y': '5A',
  MAX: 'Máx',
};

const RANGE_NAMES: Readonly<Record<PortfolioRange, string>> = {
  '1M': '1 mes',
  '3M': '3 meses',
  '6M': '6 meses',
  YTD: 'lo que va del año',
  '1Y': '1 año',
  '5Y': '5 años',
  MAX: 'todo el historial',
};

/** Con tan pocos puntos la línea casi no se ve: se marcan los puntos. */
const FEW_POINTS = 3;

export interface ValueChartProps {
  points: readonly PortfolioHistoryPoint[] | null;
  currency: PortfolioCurrency;
  range: PortfolioRange;
  onRangeChange: (range: PortfolioRange) => void;
  /** Se está pidiendo la serie (cambio de rango o de divisa). */
  loading: boolean;
  /** La petición falló. */
  failed: boolean;
  onRetry: () => void;
}

const compact = new Intl.NumberFormat('es-MX', { notation: 'compact', maximumFractionDigits: 1 });

function Swatch({ dashed, color }: { dashed?: boolean; color: string }) {
  return (
    <svg width="22" height="8" aria-hidden="true" className="shrink-0">
      <line
        x1="1"
        x2="21"
        y1="4"
        y2="4"
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={dashed ? '4 3' : undefined}
      />
    </svg>
  );
}

/**
 * Gráfico del valor del portafolio frente al capital aportado (Lightweight Charts), con selector de
 * rango, leyenda y los valores de la fecha bajo el cursor (o de la última). Los puntos sin dato son
 * huecos, no ceros; con uno o dos puntos se marcan para que se vean.
 */
export function ValueChart({
  points,
  currency,
  range,
  onRangeChange,
  loading,
  failed,
  onRetry,
}: ValueChartProps) {
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  // Cada tramo continuo de cada línea es una serie aparte (ver `historySegments`); `drawn` las
  // tiene todas para quitarlas al cambiar los datos.
  const valueSeries = useRef<ISeriesApi<'Line'>[]>([]);
  const capitalSeries = useRef<ISeriesApi<'Line'>[]>([]);
  const drawn = useRef<ISeriesApi<'Line'>[]>([]);
  const rowsRef = useRef<ReadonlyMap<number, HistoryRow>>(new Map());
  const legendId = useId();
  const [hovered, setHovered] = useState<HistoryRow | null>(null);

  const rows = useMemo(() => historyRows(points ?? []), [points]);
  const empty = rows.length === 0;
  const noNumbers = !empty && hasNoNumbers(rows);
  const drawable = !empty && !noNumbers;
  const gapNotes = useMemo(
    () =>
      [
        describeGaps(
          historyGaps(rows, 'value'),
          'precios históricos',
          'ahí el valor no se dibuja.',
        ),
        describeGaps(
          historyGaps(rows, 'netContributed'),
          'tipos de cambio',
          'ahí el capital aportado no se dibuja.',
        ),
      ].filter((note): note is string => note !== null),
    [rows],
  );

  // El gráfico se crea una vez (con su contenedor) y se destruye al desmontar o al no haber nada
  // que dibujar; el tema y los datos se aplican en efectos aparte.
  useEffect(() => {
    const container = containerRef.current;
    if (!drawable || !container) return;
    const theme = readChartTheme(container);
    const grid = { color: withAlpha(theme.grid, 0.55) };
    const crosshairLine = { color: theme.crosshair, labelBackgroundColor: theme.crosshair };
    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: theme.text,
        fontFamily: theme.fontFamily,
        fontSize: 12,
        attributionLogo: true,
      },
      grid: { vertLines: grid, horzLines: grid },
      crosshair: { mode: CrosshairMode.Normal, vertLine: crosshairLine, horzLine: crosshairLine },
      rightPriceScale: { borderColor: theme.border },
      timeScale: {
        borderColor: theme.border,
        timeVisible: false,
        rightOffset: 2,
        tickMarkFormatter: (time: Time, type: number) => formatTickMark(time, type),
      },
      localization: {
        locale: 'es-MX',
        timeFormatter: (time: Time) => (typeof time === 'number' ? formatSessionDate(time) : ''),
        priceFormatter: (price: number) => compact.format(price),
      },
      handleScroll: { vertTouchDrag: false },
    });
    chart.subscribeCrosshairMove((param) => {
      const time = typeof param.time === 'number' ? param.time : null;
      setHovered(time === null ? null : (rowsRef.current.get(time) ?? null));
    });
    chartRef.current = chart;
    return () => {
      chart.remove();
      chartRef.current = null;
      valueSeries.current = [];
      capitalSeries.current = [];
      drawn.current = [];
    };
  }, [drawable]);

  // Datos. Un hueco no se puede dibujar como un punto vacío: Lightweight Charts une con un
  // segmento recto las filas con dato que quedan a cada lado (ver `historySegments`). Por eso cada
  // tramo continuo es una serie aparte, y una serie invisible con TODAS las fechas conserva el eje
  // del tiempo (sin ella, una fecha sin dato en ninguna línea desaparecería del eje y el hueco se
  // encogería). El capital aportado va en escalones: cambia de golpe en la fecha de la operación.
  useEffect(() => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return;
    const theme = readChartTheme(container);
    for (const series of drawn.current) chart.removeSeries(series);
    drawn.current = [];
    rowsRef.current = new Map(rows.map((row) => [row.time, row]));
    const few = rows.length <= FEW_POINTS;

    const calendar = chart.addSeries(LineSeries, {
      visible: false,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    calendar.setData(rows.map((row) => ({ time: row.time as UTCTimestamp })));
    drawn.current.push(calendar);

    const addLines = (field: 'value' | 'netContributed') => {
      const created = historySegments(rows, field).map((segment) => {
        const series = chart.addSeries(
          LineSeries,
          field === 'value'
            ? { color: theme.accent, lineWidth: 3 }
            : {
                color: theme.text,
                lineWidth: 2,
                lineStyle: LineStyle.Dashed,
                lineType: LineType.WithSteps,
              },
        );
        series.applyOptions({
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: true,
          // Con pocos puntos (o un tramo de uno solo) la línea casi no se ve: se marcan los puntos.
          pointMarkersVisible: few || segment.length === 1,
        });
        series.setData(segment.map((point) => ({ ...point, time: point.time as UTCTimestamp })));
        return series;
      });
      drawn.current.push(...created);
      return created;
    };
    // El capital va debajo del valor.
    capitalSeries.current = addLines('netContributed');
    valueSeries.current = addLines('value');

    chart.timeScale().fitContent();
    setHovered(null);
  }, [rows, drawable]);

  // Tema claro u oscuro: vuelve a leer los tokens de color.
  useEffect(() => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return;
    const theme = readChartTheme(container);
    const grid = { color: withAlpha(theme.grid, 0.55) };
    const crosshairLine = { color: theme.crosshair, labelBackgroundColor: theme.crosshair };
    chart.applyOptions({
      layout: { textColor: theme.text, fontFamily: theme.fontFamily },
      grid: { vertLines: grid, horzLines: grid },
      crosshair: { vertLine: crosshairLine, horzLine: crosshairLine },
      rightPriceScale: { borderColor: theme.border },
      timeScale: { borderColor: theme.border },
    });
    for (const series of valueSeries.current) series.applyOptions({ color: theme.accent });
    for (const series of capitalSeries.current) series.applyOptions({ color: theme.text });
  }, [resolvedTheme, drawable]);

  const last = rows[rows.length - 1] ?? null;
  const first = rows[0] ?? null;
  const shown = hovered ?? last;
  const summary =
    first && last
      ? `Valor del portafolio y capital aportado del ${formatSessionDate(first.time)} al ${formatSessionDate(last.time)}. Último valor: ${formatMoney(last.value, currency)}; capital aportado: ${formatMoney(last.netContributed, currency)}.`
      : '';

  return (
    <Card className="space-y-3" data-testid="value-chart">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="radiogroup"
          aria-label="Rango del gráfico"
          className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border bg-surface-muted p-1"
        >
          {PORTFOLIO_RANGES.map((option) => (
            <label
              key={option}
              className={cx(
                'flex h-8 min-w-9 cursor-pointer items-center justify-center rounded-md px-2 text-sm font-medium text-muted-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent',
                range === option && 'bg-surface text-foreground shadow-sm',
              )}
              title={RANGE_NAMES[option]}
            >
              <input
                type="radio"
                name={`${legendId}-rango`}
                value={option}
                checked={range === option}
                onChange={() => onRangeChange(option)}
                className="sr-only"
                aria-label={RANGE_NAMES[option]}
              />
              {RANGE_LABELS[option]}
            </label>
          ))}
        </div>

        <dl
          id={legendId}
          className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm"
          aria-label="Leyenda del gráfico"
        >
          <div className="flex items-center gap-2">
            <Swatch color="var(--accent)" />
            <dt className="text-muted-foreground">Valor</dt>
            <dd className="tabular font-medium" data-testid="legend-value">
              {drawable ? formatMoney(shown?.value, currency) : NO_DATA}
            </dd>
          </div>
          <div className="flex items-center gap-2">
            <Swatch color="var(--muted-foreground)" dashed />
            <dt className="text-muted-foreground">Capital aportado</dt>
            <dd className="tabular font-medium" data-testid="legend-capital">
              {drawable ? formatMoney(shown?.netContributed, currency) : NO_DATA}
            </dd>
          </div>
          {drawable && shown && (
            <div className="text-xs text-muted-foreground" data-testid="legend-date">
              {formatSessionDate(shown.time)}
            </div>
          )}
        </dl>
      </div>

      <div className="relative">
        {drawable && (
          <>
            <p className="sr-only">{summary}</p>
            <div
              ref={containerRef}
              role="img"
              aria-label={`Gráfico del valor del portafolio frente al capital aportado (${RANGE_NAMES[range]})`}
              aria-describedby={legendId}
              className={cx('h-64 w-full sm:h-80', loading && 'opacity-50')}
            />
            {gapNotes.length > 0 && (
              <div
                className="mt-2 space-y-0.5 text-xs text-muted-foreground"
                data-testid="chart-gaps"
              >
                {gapNotes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
              </div>
            )}
          </>
        )}
        {!drawable && (
          <div className="flex h-64 items-center justify-center rounded-md bg-surface-muted/50 p-6 text-center text-sm text-muted-foreground sm:h-80">
            {loading && points === null ? (
              <div role="status" className="w-full space-y-2" aria-busy="true">
                <span className="sr-only">Cargando el gráfico…</span>
                <Skeleton className="h-48 w-full" />
              </div>
            ) : failed ? (
              <div role="alert" className="space-y-2">
                <p>No se pudo cargar el historial.</p>
                <button
                  type="button"
                  onClick={onRetry}
                  className="h-8 cursor-pointer rounded-md border px-3 text-sm font-medium text-foreground hover:bg-surface"
                >
                  Reintentar
                </button>
              </div>
            ) : noNumbers ? (
              <p>
                {NO_DATA}: faltan precios o tipos de cambio para dibujar el historial de este rango.
              </p>
            ) : (
              <p>Todavía no hay historial en este rango. Registra una operación para empezar.</p>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
