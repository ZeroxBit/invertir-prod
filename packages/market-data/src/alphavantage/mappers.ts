import { sessionDateToUnix, type Candle, type Quote, type Timeframe } from '@invertir/shared';

import type { MarketDataErrorCode } from '../errors';
import { isRecord, toNumber } from '../internal/http';

const DAY_SECONDS = 86_400;

/**
 * Convierte la serie de `TIME_SERIES_DAILY` (`"Time Series (Daily)"`, de la más reciente a la más
 * antigua) en velas diarias ascendentes con `time` a las 00:00 UTC de la fecha de la sesión.
 * Descarta las filas incompletas. Devuelve `undefined` si la respuesta no trae la serie.
 */
export function parseDailySeries(body: Record<string, unknown>): Candle[] | undefined {
  const series = body['Time Series (Daily)'];
  if (!isRecord(series)) return undefined;
  const candles: Candle[] = [];
  for (const [date, raw] of Object.entries(series)) {
    if (!isRecord(raw)) continue;
    const open = toNumber(raw['1. open']);
    const high = toNumber(raw['2. high']);
    const low = toNumber(raw['3. low']);
    const close = toNumber(raw['4. close']);
    if (open === undefined || high === undefined || low === undefined || close === undefined) {
      continue;
    }
    let time: number;
    try {
      time = sessionDateToUnix(date);
    } catch {
      continue;
    }
    candles.push({ time, open, high, low, close, volume: toNumber(raw['5. volume']) ?? 0 });
  }
  return candles.sort((a, b) => a.time - b.time);
}

/** Primer instante (00:00 UTC) de la semana (lunes) o del mes de una fecha de sesión. */
function periodStart(time: number, interval: '1w' | '1M'): number {
  if (interval === '1M') {
    const date = new Date(time * 1000);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
  }
  const day = Math.floor(time / DAY_SECONDS);
  const weekday = (((day + 4) % 7) + 7) % 7; // 0 = domingo; el día 0 (1970-01-01) fue jueves
  return (day - ((weekday + 6) % 7)) * DAY_SECONDS;
}

/**
 * Agrega velas diarias ascendentes en semanales (fechadas el lunes) o mensuales (fechadas el día
 * 1): apertura de la primera, máximo y mínimo del periodo, cierre de la última y volumen total.
 * El primer periodo puede estar incompleto si la serie diaria empieza a mitad de él.
 */
export function aggregateDaily(daily: readonly Candle[], interval: '1w' | '1M'): Candle[] {
  const groups = new Map<number, Candle[]>();
  for (const candle of daily) {
    const key = periodStart(candle.time, interval);
    const group = groups.get(key);
    if (group) group.push(candle);
    else groups.set(key, [candle]);
  }
  const merged: Candle[] = [];
  for (const [time, parts] of groups) {
    const first = parts[0] as Candle;
    const last = parts[parts.length - 1] as Candle;
    merged.push({
      time,
      open: first.open,
      high: Math.max(...parts.map((c) => c.high)),
      low: Math.min(...parts.map((c) => c.low)),
      close: last.close,
      volume: parts.reduce((sum, c) => sum + c.volume, 0),
    });
  }
  return merged.sort((a, b) => a.time - b.time);
}

/** Redondea a 4 decimales (los que usa Alpha Vantage en sus cotizaciones). */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Deriva la cotización de las dos últimas velas diarias: precio y volumen de la última, cierre
 * anterior de la penúltima, y `updatedAt` en la fecha de la última sesión (00:00 UTC). Así no hace
 * falta `GLOBAL_QUOTE`, que gastaría otra petición.
 */
export function quoteFromDaily(symbol: string, daily: readonly Candle[]): Quote | undefined {
  const last = daily[daily.length - 1];
  if (!last) return undefined;
  const previousClose = daily[daily.length - 2]?.close ?? last.close;
  const change = round4(last.close - previousClose);
  return {
    symbol,
    price: last.close,
    change,
    changePercent: previousClose !== 0 ? round4((change / previousClose) * 100) : 0,
    volume: last.volume,
    previousClose,
    dayHigh: last.high,
    dayLow: last.low,
    updatedAt: new Date(last.time * 1000).toISOString(),
  };
}

/**
 * Clasifica un aviso `Information` o `Note` de Alpha Vantage (llegan con HTTP 200):
 * - "per second" → `rate_limit` (límite de ráfaga de 1 petición por segundo);
 * - `outputsize` o "premium feature" → `plan` (p. ej., `outputsize=full` es premium);
 * - "per day" o "daily rate limit" → `budget_exhausted` (cupo diario de 25 peticiones);
 * - cualquier otra mención a "premium" → `plan`;
 * - el resto → `provider`.
 *
 * El orden importa: el aviso de ráfaga también menciona "25 requests per day", y todos los avisos
 * mencionan los planes premium.
 */
export function classifyNotice(text: string): MarketDataErrorCode {
  if (/\bper second\b/i.test(text)) return 'rate_limit';
  if (/outputsize|premium feature/i.test(text)) return 'plan';
  if (/\bper day\b|\bdaily (?:rate )?limit/i.test(text)) return 'budget_exhausted';
  if (/premium/i.test(text)) return 'plan';
  return 'provider';
}

/**
 * Clasifica un `Error Message` de Alpha Vantage:
 * - clave de API ausente o inválida → `auth`;
 * - "Invalid API call" → `provider`, y el adaptador lo marca como reintentable: solo pide símbolos
 *   de la lista curada, que existen, y se ha visto que Alpha Vantage responde así de forma
 *   intermitente a un símbolo que minutos después devuelve la serie. `not_found` queda para los
 *   símbolos que no son de la lista;
 * - el resto → `bad_request`.
 */
export function classifyErrorMessage(text: string): MarketDataErrorCode {
  if (/api ?key/i.test(text)) return 'auth';
  if (/invalid api call/i.test(text)) return 'provider';
  return 'bad_request';
}

/** Comprueba que un intervalo es de los que se agregan a partir de la serie diaria. */
export function isAggregatedInterval(interval: Timeframe): interval is '1w' | '1M' {
  return interval === '1w' || interval === '1M';
}
