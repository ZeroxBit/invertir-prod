'use client';

import { isIntraday, type Candle, type InstrumentType, type Timeframe } from '@invertir/shared';
import { useTheme } from 'next-themes';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Skeleton, cx } from '@/components/ui';
import { ApiError, getCandles } from '@/lib/api';
import { useLiveQuote } from '@/lib/realtime';
import { useIsClient } from '@/lib/use-is-client';
import { ChartController, type ChartSnapshot } from './chart-controller';
import { ChartTypeSelector, IntervalSelector, RangeSelector } from './chart-controls';
import { ChartLegend } from './chart-legend';
import { readChartTheme } from './lib/colors';
import type { ChartType } from './lib/options';
import { writePreferences } from './lib/preferences';
import {
  COMPACT_RANGE_IDS,
  RANGE_IDS,
  buildCandlesRequest,
  initialSelection,
  isIntervalAvailable,
  rangeSelection,
  selectInterval,
  type RangeId,
  type Selection,
} from './lib/ranges';
import { describeChart } from './lib/summary';
import { browserTimeZone } from './lib/time-zone';
import { useChartPreferences } from './use-chart-preferences';

/** Cada cuánto se vuelven a pedir las últimas velas (para abrir las siguientes). */
export const REFRESH_INTERVAL_MS = 60_000;

/** Número de velas que se piden en cada refresco: las últimas 3 (sin `from`). */
export const REFRESH_CANDLES = 3;

const DEFAULT_HEIGHT = 420;
const COMPACT_HEIGHT = 280;

export interface PriceChartProps {
  /** Símbolo del instrumento (`AAPL`, `EUR/USD`). */
  symbol: string;
  /** Si el instrumento tiene velas intradía (`InstrumentDetail.intraday`). */
  intraday: boolean;
  /** Si el instrumento está en seguimiento (`InstrumentDetail.tracked`); si no, no hay velas. */
  tracked: boolean;
  /** Divisa de cotización, para formatear los precios. */
  currency: string;
  /** Tipo de instrumento: decide los decimales. */
  type: InstrumentType;
  /** Alto del gráfico en píxeles (por defecto 420, y 280 en la versión compacta). */
  height?: number;
  /** Versión reducida (pestaña de resumen): solo los rangos 1D, 1M, 1A y 5A y sin selector de tipo. */
  compact?: boolean;
  /** Rango con el que se abre (por defecto 1A). */
  defaultRange?: RangeId;
}

type LoadStatus = 'ready' | 'empty' | 'error';

/** Resultado de la última petición de velas, con la clave de la selección a la que responde. */
interface LoadResult {
  key: string;
  status: LoadStatus;
  candles: Candle[];
  error?: unknown;
}

/** Recuadro con el alto del gráfico para los estados sin gráfico. */
function Message({ height, children }: { height: number; children: ReactNode }) {
  return (
    <div
      style={{ height }}
      className="flex items-center justify-center rounded-md bg-surface-muted/50 p-6 text-center text-sm text-muted-foreground"
    >
      {children}
    </div>
  );
}

/**
 * Gráfico de precios del instrumento (TradingView Lightweight Charts): velas, barras, línea, área y
 * Heikin-Ashi; intervalos de 1 minuto a 1 mes; rangos rápidos; volumen en un panel inferior;
 * leyenda con O/H/L/C, volumen y cambio de la vela bajo el cursor; y la última vela en vivo.
 *
 * Es de cliente y no pinta nada sobre el servidor salvo los controles y el marcador de carga.
 * Un instrumento sin seguimiento no tiene velas ni cotizaciones: se explica y no pide nada.
 * Usa el ancho de su contenedor; ponlo dentro de un `Card` si lo quieres con borde.
 */
export function PriceChart(props: PriceChartProps) {
  if (!props.tracked) {
    const height = props.height ?? (props.compact ? COMPACT_HEIGHT : DEFAULT_HEIGHT);
    return (
      <Message height={height}>
        Este instrumento no está en seguimiento: no hay cotizaciones ni velas
      </Message>
    );
  }
  // `key`: al cambiar de instrumento se parte de cero (selección, datos y gráfico).
  return <TrackedPriceChart key={props.symbol} {...props} />;
}

function TrackedPriceChart({
  symbol,
  intraday,
  currency,
  type,
  height,
  compact = false,
  defaultRange = '1A',
}: PriceChartProps) {
  const chartHeight = height ?? (compact ? COMPACT_HEIGHT : DEFAULT_HEIGHT);
  const isClient = useIsClient();
  const { resolvedTheme } = useTheme();
  const preferences = useChartPreferences();

  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ChartController | null>(null);
  const [snapshot, setSnapshot] = useState<ChartSnapshot | null>(null);
  const [load, setLoad] = useState<LoadResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [typeChoice, setTypeChoice] = useState<ChartType | null>(null);
  const [choice, setChoice] = useState<Selection | null>(null);

  // Lo elegido en pantalla manda; si no, lo guardado y, si no, los valores por defecto.
  const chartType: ChartType =
    typeChoice ?? preferences.chartType ?? (compact ? 'area' : 'candles');
  const chosen = choice && isIntervalAvailable(choice.interval, intraday) ? choice : null;
  const selection: Selection =
    chosen ??
    (compact
      ? rangeSelection(defaultRange, intraday)
      : initialSelection({ defaultRange, savedInterval: preferences.interval, intraday }));
  const { interval, range } = selection;

  const requestKey = `${symbol}|${interval}|${range ?? '-'}|${attempt}`;
  const current = load?.key === requestKey ? load : null;
  const status: 'loading' | LoadStatus = current?.status ?? 'loading';
  const ready = status === 'ready';

  const quote = useLiveQuote(symbol);

  // El gráfico se crea una vez y se quita al desmontar; el resto de efectos le dan órdenes.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const controller = new ChartController(container, { onSnapshot: setSnapshot });
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.setInstrument({ symbol, type });
  }, [symbol, type]);

  useEffect(() => {
    controllerRef.current?.setChartType(chartType);
  }, [chartType]);

  // Colores: salen de los tokens CSS. `next-themes` cambia la clase de <html> en un efecto de su
  // proveedor, que corre DESPUÉS de los de sus hijos: se espera a que termine el ciclo de efectos.
  useEffect(() => {
    const container = containerRef.current;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled && container) controllerRef.current?.setTheme(readChartTheme(container));
    });
    return () => {
      cancelled = true;
    };
  }, [resolvedTheme]);

  // Petición de velas. Cambiar de intervalo, de rango o de instrumento cancela la anterior: gana la
  // última (una respuesta cancelada no llega a guardarse).
  useEffect(() => {
    // Hasta hidratar se ignoran las preferencias guardadas: se espera para no pedir dos veces.
    if (!isClient) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { query, fallback } = buildCandlesRequest({ interval, range }, new Date());

    async function fetchCandles() {
      try {
        let response = await getCandles(symbol, query, { signal });
        // Un rango sin velas (1D en fin de semana o festivo): las últimas disponibles.
        if (response.candles.length === 0 && fallback) {
          response = await getCandles(symbol, fallback, { signal });
        }
        if (signal.aborted) return;
        const { candles } = response;
        setLoad({ key: requestKey, status: candles.length > 0 ? 'ready' : 'empty', candles });
      } catch (error) {
        if (signal.aborted) return;
        setLoad({ key: requestKey, status: 'error', candles: [], error });
      }
    }
    void fetchCandles();

    return () => controller.abort();
  }, [isClient, symbol, interval, range, requestKey]);

  // Lleva las velas recibidas al gráfico y, justo después, la última cotización conocida.
  useEffect(() => {
    if (current?.status !== 'ready') return;
    controllerRef.current?.setData(current.candles, interval);
  }, [current, interval]);

  // En vivo: cada cotización actualiza la última vela.
  useEffect(() => {
    if (!quote || !ready) return;
    controllerRef.current?.applyQuote(quote);
  }, [quote, ready, current]);

  // Cada 60 s se piden las últimas velas: la vela nueva aparece cuando cambia el bucket.
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const timer = setInterval(async () => {
      try {
        const response = await getCandles(
          symbol,
          { interval, limit: REFRESH_CANDLES },
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) controllerRef.current?.applyCandles(response.candles);
      } catch {
        // Un fallo suelto no importa: se vuelve a intentar en el siguiente ciclo.
      }
    }, REFRESH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [ready, symbol, interval]);

  const handleTypeChange = (next: ChartType) => {
    setTypeChoice(next);
    writePreferences({ chartType: next });
  };
  const handleIntervalChange = (next: Timeframe) => {
    setChoice(selectInterval(selection, next));
    writePreferences({ interval: next });
  };
  const handleRangeChange = (next: RangeId) => {
    const nextSelection = rangeSelection(next, intraday);
    setChoice(nextSelection);
    if (!compact) writePreferences({ interval: nextSelection.interval });
  };

  const timeZone = isClient ? browserTimeZone() : undefined;
  const hasSnapshot = ready && snapshot !== null && snapshot.count > 0;
  const label = {
    loading: `Gráfico de ${symbol}: cargando datos.`,
    error: `Gráfico de ${symbol}: no se pudieron cargar los datos.`,
    empty: `Gráfico de ${symbol}: sin datos.`,
    ready: hasSnapshot
      ? describeChart({
          symbol,
          interval,
          chartType,
          currency,
          type,
          first: snapshot.first,
          last: snapshot.last,
        })
      : `Gráfico de ${symbol}: cargando datos.`,
  }[status];

  return (
    <div className="flex flex-col gap-3">
      {!compact && (
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <IntervalSelector value={interval} intraday={intraday} onChange={handleIntervalChange} />
          <ChartTypeSelector value={chartType} onChange={handleTypeChange} />
        </div>
      )}

      <ChartLegend
        legend={hasSnapshot ? snapshot.legend : null}
        interval={interval}
        symbol={symbol}
        currency={currency}
        type={type}
        showVolume={snapshot?.hasVolume ?? false}
        timeZone={timeZone}
      />

      <div className="relative" style={{ height: chartHeight }}>
        <div ref={containerRef} role="img" aria-label={label} className="absolute inset-0" />
        {status === 'loading' && (
          <div role="status" aria-busy="true" className="absolute inset-0 z-10">
            <Skeleton className="h-full w-full" />
            <span className="sr-only">Cargando el gráfico…</span>
          </div>
        )}
        {status === 'error' && (
          <div
            role="alert"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-surface p-6 text-center"
          >
            <p className="text-sm text-muted-foreground">
              No se pudieron cargar los datos del gráfico.
              {current?.error instanceof ApiError && <> {current.error.message}.</>}
            </p>
            <button
              type="button"
              onClick={() => setAttempt((value) => value + 1)}
              className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
            >
              Reintentar
            </button>
          </div>
        )}
        {status === 'empty' && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface p-6 text-center text-sm text-muted-foreground">
            No hay datos de este instrumento
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <RangeSelector
          value={range}
          ranges={compact ? COMPACT_RANGE_IDS : RANGE_IDS}
          onChange={handleRangeChange}
        />
        <p
          className={cx(
            'text-xs text-muted-foreground',
            !(isClient && timeZone && isIntraday(interval)) && 'invisible',
          )}
        >
          {timeZone && isIntraday(interval) ? `Horas en tu zona horaria (${timeZone})` : ' '}
        </p>
      </div>
    </div>
  );
}
