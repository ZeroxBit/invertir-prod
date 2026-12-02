import {
  isIntraday,
  type Candle,
  type CandlesQuery,
  type InstrumentDetail,
  type Timeframe,
} from '@invertir/shared';
import type { VisibleSpec } from './indicators/warmup';
import { visibleStartIndex } from './indicators/warmup';

/** Estado de un símbolo comparado. */
export type CompareLoadStatus = 'loading' | 'ready' | 'daily-only' | 'no-data' | 'error';

/** Lo que se sabe de un símbolo comparado tras pedir su instrumento y sus velas. */
export interface CompareLoad {
  /** Clave de la selección (intervalo, rango, calentamiento) a la que responde. */
  key: string;
  status: Exclude<CompareLoadStatus, 'loading'>;
  name?: string;
  candles: Candle[];
  visibleStart: number;
}

/** Peticiones que hace {@link loadCompared} (se pasan para poder probarla sin red). */
export interface CompareFetchers {
  getInstrument: (symbol: string) => Promise<InstrumentDetail>;
  getCandles: (symbol: string, query: CandlesQuery) => Promise<{ candles: Candle[] }>;
}

export interface CompareRequest {
  interval: Timeframe;
  query: CandlesQuery;
  fallback?: CandlesQuery;
  visible: VisibleSpec;
  fallbackVisible?: VisibleSpec;
}

/**
 * Carga un símbolo comparado con la misma petición de velas que el principal (mismo intervalo y
 * rango, y el mismo calentamiento). Casos especiales, sin pedir velas: un instrumento SIN
 * seguimiento no tiene (`no-data`) y uno sin intradía con un intervalo intradía solo tiene velas
 * diarias (`daily-only`). Un rango vacío (fin de semana) usa la alternativa, como el principal.
 * Un fallo no se lanza: es el estado `error` de ese símbolo y no afecta a los demás.
 */
export async function loadCompared(
  symbol: string,
  key: string,
  request: CompareRequest,
  fetchers: CompareFetchers,
): Promise<CompareLoad> {
  let name: string | undefined;
  try {
    const instrument = await fetchers.getInstrument(symbol);
    name = instrument.name;
    if (!instrument.tracked) return { key, status: 'no-data', name, candles: [], visibleStart: 0 };
    if (!instrument.intraday && isIntraday(request.interval)) {
      return { key, status: 'daily-only', name, candles: [], visibleStart: 0 };
    }

    let { candles } = await fetchers.getCandles(symbol, request.query);
    let visible = request.visible;
    if (candles.length === 0 && request.fallback) {
      ({ candles } = await fetchers.getCandles(symbol, request.fallback));
      visible = request.fallbackVisible ?? visible;
    }
    if (candles.length === 0) return { key, status: 'no-data', name, candles: [], visibleStart: 0 };
    return {
      key,
      status: 'ready',
      name,
      candles,
      visibleStart: visibleStartIndex(candles, visible),
    };
  } catch (error) {
    // Una cancelación la gestiona quien llama (no es un estado del símbolo).
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return { key, status: 'error', name, candles: [], visibleStart: 0 };
  }
}
