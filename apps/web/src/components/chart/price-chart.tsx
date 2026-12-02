'use client';

import { isIntraday, type Candle, type InstrumentType, type Timeframe } from '@invertir/shared';
import { useTheme } from 'next-themes';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { InstrumentSummary } from '@invertir/shared';
import { priceDecimals } from '@/lib/format';
import { Skeleton, cx } from '@/components/ui';
import { ApiError, getCandles, getInstrument } from '@/lib/api';
import { useLiveQuote, useLiveQuotes } from '@/lib/realtime';
import { useIsClient } from '@/lib/use-is-client';
import { ChartController, type ChartSnapshot, type CompareEntry } from './chart-controller';
import { CompareLegend, type CompareChip } from './compare-legend';
import { CompareMenu } from './compare-menu';
import { COMPARE_SLOTS } from './lib/compare';
import { loadCompared, type CompareLoad, type CompareLoadStatus } from './lib/compare-load';
import { useCompareParam } from './use-compare-param';
import { ChartTypeSelector, IntervalSelector, RangeSelector } from './chart-controls';
import { ChartLegend } from './chart-legend';
import { IndicatorLegend } from './indicator-legend';
import { IndicatorMenu } from './indicator-menu';
import {
  addIndicator,
  countPanels,
  removeIndicator,
  updateIndicator,
} from './lib/indicators/config';
import { indicatorName } from './lib/indicators/definitions';
import {
  PANEL_HEIGHT,
  type IndicatorInstance,
  type IndicatorKind,
  type IndicatorParams,
} from './lib/indicators/types';
import { requiredWarmup, visibleStartIndex, warmupTier } from './lib/indicators/warmup';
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
  /**
   * Valor de `?comparar=` con el que el servidor pintó la página (los símbolos comparados). Sirve
   * para hidratar sin diferencias; después manda la dirección del navegador.
   */
  initialCompare?: string;
}

type LoadStatus = 'ready' | 'empty' | 'error';

/** Resultado de la última petición de velas, con la clave de la selección a la que responde. */
interface LoadResult {
  key: string;
  status: LoadStatus;
  candles: Candle[];
  /** Posición de la primera vela visible: las anteriores son calentamiento de los indicadores. */
  visibleStart: number;
  /** Se vuelve a pedir la misma selección (más velas): se conserva el zoom si sigue cabiendo. */
  keepView: boolean;
  error?: unknown;
}

/** Un símbolo comparado cargado, con la selección (intervalo y rango) a la que responde. */
type StoredCompareLoad = CompareLoad & { selection: string };

/** Sin símbolos comparados (la misma lista siempre, para no provocar renders de más). */
const NO_SYMBOLS: readonly string[] = [];

/** Sin indicadores (la misma lista siempre, para no provocar renders de más). */
const NO_INDICATORS: readonly IndicatorInstance[] = [];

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
  initialCompare,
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
  const [indicatorChoice, setIndicatorChoice] = useState<readonly IndicatorInstance[] | null>(null);
  /** Calentamiento mínimo ya pedido para una selección: quitar un indicador no lo reduce. */
  const [warmupFloor, setWarmupFloor] = useState<{ key: string; value: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [compareSymbols, setCompareSymbols] = useCompareParam(symbol, initialCompare);
  const [compareLoads, setCompareLoads] = useState<Record<string, StoredCompareLoad>>({});
  /** Qué selección se cargó por última vez (para saber si una recarga conserva el zoom). */
  const lastLoadedSelection = useRef<string | null>(null);
  /** Símbolo comparado → clave de la petición en curso o ya hecha (no se repite). */
  const comparedKeys = useRef(new Map<string, string>());

  // La comparación solo existe en el gráfico completo.
  const comparing = !compact && compareSymbols.length > 0;
  const activeCompare = comparing ? compareSymbols : NO_SYMBOLS;

  // Lo elegido en pantalla manda; si no, lo guardado y, si no, los valores por defecto. Al
  // comparar, el gráfico es de líneas (sin tocar lo elegido: al terminar vuelve su tipo).
  const chosenType: ChartType =
    typeChoice ?? preferences.chartType ?? (compact ? 'area' : 'candles');
  const chartType: ChartType = comparing ? 'line' : chosenType;
  const chosen = choice && isIntervalAvailable(choice.interval, intraday) ? choice : null;
  const selection: Selection =
    chosen ??
    (compact
      ? rangeSelection(defaultRange, intraday)
      : initialSelection({ defaultRange, savedInterval: preferences.interval, intraday }));
  const { interval, range } = selection;

  // Los indicadores (los mismos para todos los símbolos) solo existen en el gráfico completo.
  const indicators: readonly IndicatorInstance[] = compact
    ? NO_INDICATORS
    : (indicatorChoice ?? preferences.indicators ?? NO_INDICATORS);
  // Velas extra ANTES del rango visible para que los indicadores sean válidos desde la primera
  // visible. Quitar un indicador no baja el calentamiento ya pedido (así no se vuelve a cargar).
  const selectionKey = `${interval}|${range ?? '-'}`;
  const warmup = Math.max(
    warmupFloor?.key === selectionKey ? warmupFloor.value : 0,
    warmupTier(requiredWarmup(indicators, interval)),
  );

  const requestKey = `${symbol}|${interval}|${range ?? '-'}|${warmup}|${attempt}`;
  const compareKey = `${interval}|${range ?? '-'}|${warmup}|${attempt}`;
  const current = load?.key === requestKey ? load : null;
  // Mientras llega una petición nueva, el gráfico sigue con los datos de la anterior ("refreshing"):
  // el marcador de carga a pantalla completa es solo para la primera carga.
  const status: 'loading' | 'refreshing' | LoadStatus =
    current?.status ?? (load?.status === 'ready' ? 'refreshing' : 'loading');
  const ready = status === 'ready';
  const showChart = ready || status === 'refreshing';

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

  useEffect(() => {
    controllerRef.current?.setIndicators(indicators);
  }, [indicators]);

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
    const request = buildCandlesRequest({ interval, range }, new Date(), warmup);
    const { query, fallback } = request;

    async function fetchCandles() {
      try {
        let response = await getCandles(symbol, query, { signal });
        let visible = request.visible;
        // Un rango sin velas (1D en fin de semana o festivo): las últimas disponibles.
        if (response.candles.length === 0 && fallback) {
          response = await getCandles(symbol, fallback, { signal });
          visible = request.fallbackVisible ?? visible;
        }
        if (signal.aborted) return;
        const { candles } = response;
        const keepView = lastLoadedSelection.current === selectionKey;
        lastLoadedSelection.current = selectionKey;
        setLoad({
          key: requestKey,
          status: candles.length > 0 ? 'ready' : 'empty',
          candles,
          visibleStart: visibleStartIndex(candles, visible),
          keepView,
        });
      } catch (error) {
        if (signal.aborted) return;
        setLoad({
          key: requestKey,
          status: 'error',
          candles: [],
          visibleStart: 0,
          keepView: false,
          error,
        });
      }
    }
    void fetchCandles();

    return () => controller.abort();
  }, [isClient, symbol, interval, range, selectionKey, warmup, requestKey]);

  // Lleva las velas recibidas al gráfico y, justo después, la última cotización conocida.
  useEffect(() => {
    if (current?.status !== 'ready') return;
    controllerRef.current?.setData(
      current.candles,
      interval,
      current.visibleStart,
      current.keepView,
    );
  }, [current, interval]);

  // Cada símbolo comparado carga su instrumento y sus velas con la MISMA petición que el principal
  // (mismo intervalo, rango y calentamiento). Los errores son por símbolo.
  useEffect(() => {
    if (!isClient || activeCompare.length === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    const request = { interval, ...buildCandlesRequest({ interval, range }, new Date(), warmup) };
    const fetchers = {
      getInstrument: (target: string) => getInstrument(target, { signal }),
      getCandles: (target: string, query: Parameters<typeof getCandles>[1]) =>
        getCandles(target, query, { signal }),
    };
    const keys = comparedKeys.current;
    const pending = new Set<string>();
    for (const target of activeCompare) {
      if (keys.get(target) === compareKey) continue;
      keys.set(target, compareKey);
      pending.add(target);
      loadCompared(target, compareKey, request, fetchers).then(
        (result) => {
          pending.delete(target);
          if (!signal.aborted) {
            setCompareLoads((all) => ({
              ...all,
              [target]: { ...result, selection: selectionKey },
            }));
          }
        },
        () => {
          // Cancelada: se volverá a pedir en la siguiente ejecución del efecto.
        },
      );
    }
    return () => {
      controller.abort();
      // Las que seguían en curso se pedirán de nuevo: no deben quedar marcadas como hechas.
      for (const target of pending) {
        if (keys.get(target) === compareKey) keys.delete(target);
      }
    };
  }, [isClient, activeCompare, interval, range, selectionKey, warmup, compareKey]);

  // Lo que se le da al gráfico: los símbolos comparados cuyas velas corresponden a la selección
  // actual (los demás cuentan para el modo comparación pero no se dibujan todavía).
  const compareEntries = useMemo<CompareEntry[]>(
    () =>
      activeCompare.map((target, position) => {
        const stored = compareLoads[target];
        const fresh = stored?.selection === selectionKey && stored.status === 'ready';
        return {
          symbol: target,
          slot: COMPARE_SLOTS[position] ?? position,
          candles: fresh ? stored.candles : null,
          visibleStart: fresh ? stored.visibleStart : 0,
        };
      }),
    [activeCompare, compareLoads, selectionKey],
  );

  // Se avisa al gráfico cuando los datos principales coinciden con la selección (si no, el
  // gráfico aún tiene los anteriores y sus velas no encajarían con las de los comparados).
  useEffect(() => {
    if (!ready && compareEntries.length > 0) return;
    controllerRef.current?.setComparison(compareEntries);
  }, [compareEntries, ready]);

  // En vivo: los comparados se actualizan con sus cotizaciones (como el principal).
  const liveCompare = useLiveQuotes(activeCompare);
  useEffect(() => {
    if (!ready) return;
    for (const target of activeCompare) {
      const quote = liveCompare[target];
      if (quote) controllerRef.current?.applyCompareQuote(target, quote);
    }
  }, [liveCompare, activeCompare, compareEntries, ready]);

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

  /** Aplica una lista de indicadores: se guarda y no baja el calentamiento ya pedido. */
  const commitIndicators = (next: readonly IndicatorInstance[]) => {
    setWarmupFloor({ key: selectionKey, value: warmup });
    setIndicatorChoice(next);
    writePreferences({ indicators: [...next] });
  };
  const handleAddIndicator = (kind: IndicatorKind) => {
    const result = addIndicator(indicators, kind, interval);
    if (result.ok) commitIndicators(result.instances);
  };
  const handleUpdateIndicator = (id: string, params: IndicatorParams) =>
    commitIndicators(updateIndicator(indicators, id, params));
  const handleRemoveIndicator = (id: string) => commitIndicators(removeIndicator(indicators, id));

  const handleAddCompare = (item: InstrumentSummary) =>
    setCompareSymbols([...compareSymbols, item.symbol.toUpperCase()]);
  const handleRemoveCompare = (target: string) =>
    setCompareSymbols(compareSymbols.filter((item) => item !== target));

  const timeZone = isClient ? browserTimeZone() : undefined;
  const indicatorDecimals = priceDecimals(snapshot?.last?.close ?? 0, { symbol, type });
  const boxHeight = chartHeight + countPanels(indicators) * PANEL_HEIGHT;
  const hasSnapshot = showChart && snapshot !== null && snapshot.count > 0;
  const readyLabel = hasSnapshot
    ? describeChart({
        symbol,
        interval,
        chartType,
        currency,
        type,
        first: snapshot.first,
        last: snapshot.last,
        indicators: indicators.map(indicatorName),
        compared: activeCompare,
      })
    : `Gráfico de ${symbol}: cargando datos.`;
  const label = {
    loading: `Gráfico de ${symbol}: cargando datos.`,
    refreshing: `${readyLabel} Actualizando datos.`,
    error: `Gráfico de ${symbol}: no se pudieron cargar los datos.`,
    empty: `Gráfico de ${symbol}: sin datos.`,
    ready: readyLabel,
  }[status];

  // Chips de la comparación: el principal y cada comparado con su estado, color y % de la leyenda.
  const compareChips: CompareChip[] = activeCompare.map((target) => {
    const stored = compareLoads[target];
    const fresh = stored?.selection === selectionKey;
    const state: CompareLoadStatus = !stored || !fresh ? 'loading' : stored.status;
    return {
      symbol: target,
      name: stored?.name,
      status: state,
      percent: snapshot?.compareValues[target] ?? null,
      color: snapshot?.compareColors[target],
    };
  });
  // Aún faltan las velas de algún comparado para esta selección (se sigue viendo lo que había).
  const compareLoading = activeCompare.some(
    (target) => compareLoads[target]?.selection !== selectionKey,
  );
  const refreshing = status === 'refreshing' || (status === 'ready' && compareLoading);

  return (
    <div className="flex flex-col gap-3">
      {!compact && (
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <IntervalSelector value={interval} intraday={intraday} onChange={handleIntervalChange} />
          <div ref={menuRef} className="flex flex-wrap items-center gap-2">
            <ChartTypeSelector value={chartType} onChange={handleTypeChange} locked={comparing} />
            <IndicatorMenu instances={indicators} interval={interval} onAdd={handleAddIndicator} />
            <CompareMenu main={symbol} symbols={compareSymbols} onAdd={handleAddCompare} />
          </div>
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

      {comparing && (
        <CompareLegend
          main={{
            symbol,
            percent: hasSnapshot ? snapshot.mainPercent : null,
            color: 'var(--accent)',
          }}
          chips={compareChips}
          onRemove={handleRemoveCompare}
        />
      )}

      {!compact && (
        <IndicatorLegend
          instances={indicators}
          readouts={hasSnapshot ? snapshot.indicatorValues : {}}
          colors={snapshot?.indicatorColors ?? {}}
          interval={interval}
          comparing={comparing}
          decimals={indicatorDecimals}
          onUpdate={handleUpdateIndicator}
          onRemove={handleRemoveIndicator}
          fallbackFocus={() =>
            menuRef.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus()
          }
        />
      )}

      <div className="relative" style={{ height: boxHeight }}>
        <div ref={containerRef} role="img" aria-label={label} className="absolute inset-0" />
        {refreshing && (
          <div
            role="status"
            data-refreshing="true"
            className="pointer-events-none absolute top-2 left-2 z-10 inline-flex items-center gap-1.5 rounded-full border bg-surface/90 px-2.5 py-1 text-xs text-muted-foreground shadow-sm"
          >
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-accent motion-safe:animate-pulse"
            />
            Actualizando…
          </div>
        )}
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
