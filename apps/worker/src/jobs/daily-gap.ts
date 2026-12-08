import { isIrishListed, type MarketDataProvider } from '@invertir/market-data';
import type { Candle, InstrumentType } from '@invertir/shared';

import { BACKFILL_CANDLE_LIMIT, DAILY_SYNC_CANDLE_LIMIT } from '../constants';
import type { CandleStore } from '../db/ports';
import { canHaveSplit, comparedSessions, detectSplit, SPLIT_MIN_SESSIONS } from './split-detection';
import type { JobLogger } from './types';

const DAY_MS = 86_400_000;

/**
 * Días de retraso de la última vela diaria guardada a partir de los cuales falta un tramo del
 * histórico. `daily-sync` pide las 10 últimas sesiones (unos 14 días naturales en acciones, 10 en
 * cripto): lo que se queda por debajo de eso lo cubre él solo. 7 días deja margen de sobra para un
 * fin de semana largo o un festivo (un valor al día vive a 1-5 días de retraso) y, a la vez, no
 * pide nada que `daily-sync` no repare. En un símbolo sano nunca se dispara.
 */
export const DAILY_GAP_DAYS = 7;

/** `true` si `last` (inicio de la última vela diaria guardada) va más de {@link DAILY_GAP_DAYS} por detrás de `reference`. */
export function isBehind(last: Date, reference: Date): boolean {
  return reference.getTime() - last.getTime() > DAILY_GAP_DAYS * DAY_MS;
}

/**
 * Velas diarias que hay que pedir para cubrir desde `last` hasta `now` con solape sobre lo ya guardado:
 * los días naturales del hueco más una ventana de `daily-sync` (en acciones las sesiones son menos que
 * los días, así que sobra margen). Una petición de hasta 5000 velas cuesta lo mismo que una de 10: 1
 * crédito.
 */
export function gapLimit(last: Date, now: Date): number {
  const days = Math.max(0, Math.ceil((now.getTime() - last.getTime()) / DAY_MS));
  return Math.min(BACKFILL_CANDLE_LIMIT, days + DAILY_SYNC_CANDLE_LIMIT);
}

/** Dependencias de {@link fillDailyGap}. */
export interface DailyGapDeps {
  provider: MarketDataProvider;
  candles: Pick<CandleStore, 'closesAt'>;
  logger: JobLogger;
}

/** Instrumento para el que se cubre el hueco. */
export interface DailyGapInstrument {
  id: number;
  symbol: string;
  type: InstrumentType;
}

/**
 * Pide las velas diarias que faltan desde `last` (inicio de la última vela guardada) hasta `now` y
 * devuelve lo que hay que escribir; si el proveedor no tiene nada posterior a `last`, una lista
 * vacía. Cuesta 1 crédito (2 si hay que recurrir al histórico completo).
 *
 * En acciones y ETF (menos los irlandeses, que no vienen ajustados) la petición se aprovecha para
 * comprobar la escala, porque durante el hueco pudo haber un split:
 *
 * - Si la ventana pedida se solapa con velas guardadas, se compara con {@link detectSplit}; si hay
 *   un split se recarga el histórico completo (5000), como hace `daily-sync`.
 * - Si no hay solape suficiente (menos de {@link SPLIT_MIN_SESSIONS} sesiones coincidentes) no se
 *   puede saber si la escala sigue siendo la misma: también se pide el histórico completo, para que
 *   quede coherente.
 *
 * Si el histórico completo trae menos velas que la petición corta, falla sin escribir nada.
 */
export async function fillDailyGap(
  deps: DailyGapDeps,
  instrument: DailyGapInstrument,
  last: Date,
  now: Date,
): Promise<readonly Candle[]> {
  const { provider, candles, logger } = deps;
  const { symbol } = instrument;
  const requested = gapLimit(last, now);
  const fetched = await provider.getCandles(symbol, '1d', { limit: requested });

  const newest = fetched.reduce((max, candle) => Math.max(max, candle.time), 0);
  if (newest * 1000 <= last.getTime()) return [];

  if (
    !canHaveSplit(instrument.type) ||
    isIrishListed(symbol) ||
    requested >= BACKFILL_CANDLE_LIMIT
  ) {
    return fetched;
  }
  const stored = await candles.closesAt(instrument.id, comparedSessions(fetched));
  const split = stored.size >= SPLIT_MIN_SESSIONS ? detectSplit(stored, fetched) : undefined;
  if (stored.size >= SPLIT_MIN_SESSIONS && !split) return fetched;

  logger.warn(
    split
      ? `${symbol} parece haber tenido un split durante el hueco (las velas guardadas valen ` +
          `${Number(split.ratio.toFixed(4))} veces las nuevas en las ${split.sessions} sesiones ` +
          'comparadas): se recarga el histórico diario completo'
      : `las ${fetched.length} velas pedidas de ${symbol} no se solapan lo bastante con las guardadas ` +
          `(${stored.size} sesiones coincidentes) para comprobar la escala: se pide el histórico ` +
          'diario completo',
  );
  const full = await provider.getCandles(symbol, '1d', { limit: BACKFILL_CANDLE_LIMIT });
  if (full.length < fetched.length) {
    throw new Error(`la recarga del histórico de ${symbol} devolvió solo ${full.length} velas`);
  }
  return full;
}
