import {
  CANDLES_DEFAULT_LIMIT,
  CANDLES_MAX_LIMIT,
  isIntraday,
  isValidSymbol,
  normalizeSymbol,
  toUnixSeconds,
  type Candle,
  type Quote,
  type Timeframe,
  type Instrument,
  type InstrumentSummary,
} from '@invertir/shared';

import { clockToMs, type Clock } from '../credit-limiter';
import { MarketDataError } from '../errors';
import { DAILY_ONLY_MESSAGE, supportsIntraday } from '../ireland';
import type { GetCandlesOptions, MarketDataProvider } from '../provider';
import { searchLocal } from '../search';
import {
  DAY_SECONDS,
  HISTORY_START_DAY,
  dayOfYmd,
  latestBarAt,
  latestCompletedBarAt,
  previousSessionDay,
  sessionDayAt,
  sessionOnDay,
  weekdayOf,
  ymdOf,
  type LatestBar,
  type SessionKind,
} from './calendar';
import {
  MOCK_CATALOG,
  countryOf,
  micCodeOf,
  sessionKindOf,
  type MockInstrumentSpec,
} from './catalog';
import { PriceModel, roundTo, type Ohlcv } from './price-model';

/** Opciones de {@link MockMarketDataProvider}. */
export interface MockMarketDataProviderOptions {
  /** Reloj; por defecto, `Date.now`. Inyéctalo para fijar el "ahora" en los tests. */
  now?: Clock;
}

/** Duración en segundos de los intervalos intradía. */
const INTRADAY_SECONDS: Readonly<Partial<Record<Timeframe, number>>> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14_400,
};

const DEFAULT_SEARCH_LIMIT = 10;
/** Máximo de velas diarias que se conservan en la caché (cada una es un objeto pequeño). */
const DAILY_CACHE_MAX = 50_000;

/** Duración de una sesión en minutos. */
function sessionMinutes(session: { startSec: number; endSec: number }): number {
  return (session.endSec - session.startSec) / 60;
}

/**
 * Última barra disponible en un instante: la del minuto en curso si el mercado está abierto o la
 * del último cierre; en los valores de solo velas diarias (`europe`), la de la última sesión
 * terminada.
 */
function latestBarOf(kind: SessionKind, nowSec: number): LatestBar | undefined {
  return kind === 'europe' ? latestCompletedBarAt(kind, nowSec) : latestBarAt(kind, nowSec);
}

/** Combina velas consecutivas en una sola. */
function combine(parts: readonly Ohlcv[]): Ohlcv | undefined {
  const [first] = parts;
  const last = parts[parts.length - 1];
  if (!first || !last) return undefined;
  return {
    open: first.open,
    high: Math.max(...parts.map((p) => p.high)),
    low: Math.min(...parts.map((p) => p.low)),
    close: last.close,
    volume: parts.reduce((sum, p) => sum + p.volume, 0),
  };
}

/** Un periodo semanal o mensual: días de sesión `[startDay, endDay)`. */
interface Period {
  startDay: number;
  endDay: number;
}

/**
 * Proveedor de datos sintético para desarrollar y probar sin gastar créditos de API.
 *
 * - **Catálogo fijo** de 23 instrumentos de EE.UU. (acciones, ETF, tres pares de divisas y dos
 *   criptomonedas).
 * - **Determinista**: el mismo (símbolo, instante) da siempre el mismo precio. Ver
 *   {@link PriceModel}.
 * - **Sesiones**: acciones y ETF negocian de lunes a viernes de 9:30 a 16:00 (hora de Nueva
 *   York, sin festivos); las divisas, 24 horas de lunes a viernes (días UTC); la cripto, 24x7.
 *   Las velas diarias, semanales y mensuales siguen los mismos días.
 * - **Coherencia**: los intervalos mayores a 1 minuto agregan las mismas barras de 1 minuto, y
 *   el `price` de una cotización es el `close` de la última vela de 1 minuto en ese instante.
 *   Las velas solo llegan hasta "ahora": la última está en curso, con los datos hasta el
 *   minuto actual.
 * - Divisas y cripto no tienen volumen (0), como en Twelve Data.
 */
export class MockMarketDataProvider implements MarketDataProvider {
  readonly name = 'mock';

  private readonly now: Clock;
  private readonly models = new Map<string, PriceModel>();
  private readonly dailyCache = new Map<string, Ohlcv>();

  constructor(options: MockMarketDataProviderOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  /** Catálogo completo del mock. */
  async listInstruments(): Promise<Instrument[]> {
    return MOCK_CATALOG.map((spec) => {
      const instrument: Instrument = {
        symbol: spec.symbol,
        name: spec.name,
        exchange: spec.exchange,
        type: spec.type,
        currency: spec.currency,
      };
      const country = countryOf(spec);
      if (country !== undefined) instrument.country = country;
      if (spec.sector !== undefined) instrument.sector = spec.sector;
      if (spec.industry !== undefined) instrument.industry = spec.industry;
      if (spec.isin !== undefined) instrument.isin = spec.isin;
      const micCode = micCodeOf(spec);
      if (micCode !== undefined) instrument.micCode = micCode;
      return instrument;
    });
  }

  /**
   * Busca por símbolo o nombre (sin distinguir mayúsculas). Orden: símbolo exacto, símbolo que
   * empieza por el texto, nombre que empieza por el texto, palabra del nombre, y después el
   * resto de coincidencias; a igualdad, el orden del catálogo.
   */
  async searchInstruments(
    query: string,
    limit: number = DEFAULT_SEARCH_LIMIT,
  ): Promise<InstrumentSummary[]> {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new MarketDataError('bad_request', 'limit debe ser un entero positivo');
    }
    return searchLocal(
      MOCK_CATALOG,
      query,
      limit,
      (spec) => spec.symbol,
      (spec) => spec.name,
    ).map((spec) => {
      const result: InstrumentSummary = {
        symbol: spec.symbol,
        name: spec.name,
        exchange: spec.exchange,
        type: spec.type,
        currency: spec.currency,
      };
      const micCode = micCodeOf(spec);
      if (micCode !== undefined) result.micCode = micCode;
      return result;
    });
  }

  /** Cotizaciones en el orden pedido; omite los símbolos que no están en el catálogo. */
  async getQuotes(symbols: string[]): Promise<Quote[]> {
    const nowSec = this.nowSeconds();
    const quotes: Quote[] = [];
    for (const symbol of new Set(symbols.map(normalizeSymbol).filter(isValidSymbol))) {
      const spec = this.find(symbol);
      if (!spec) continue;
      const quote = this.quoteOf(spec, nowSec);
      if (quote) quotes.push(quote);
    }
    return quotes;
  }

  /**
   * Velas en orden ascendente. Solo hay datos entre 2010-01-01 y "ahora"; sin `limit` se
   * devuelven 500 (o todo el rango, hasta 5000, si se indica `from`).
   *
   * @throws {MarketDataError} `not_found` si el símbolo no está en el catálogo; `bad_request` si
   * los parámetros no son válidos.
   */
  async getCandles(
    symbol: string,
    interval: Timeframe,
    opts: GetCandlesOptions = {},
  ): Promise<Candle[]> {
    const spec = this.find(normalizeSymbol(symbol));
    if (!spec)
      throw new MarketDataError('not_found', `Símbolo no encontrado en el mock: ${symbol}`);
    // Como con el proveedor real, de los ETF irlandeses solo hay velas diarias, semanales y mensuales.
    if (isIntraday(interval) && !supportsIntraday(spec.symbol)) {
      throw new MarketDataError('plan', DAILY_ONLY_MESSAGE, { retryable: false });
    }
    const { from, to, limit } = opts;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      throw new MarketDataError('bad_request', 'limit debe ser un entero positivo');
    }
    for (const date of [from, to]) {
      if (date !== undefined && Number.isNaN(date.getTime())) {
        throw new MarketDataError('bad_request', 'Fecha inválida en el rango de velas');
      }
    }
    const maxCandles = Math.min(
      limit ?? (from ? CANDLES_MAX_LIMIT : CANDLES_DEFAULT_LIMIT),
      CANDLES_MAX_LIMIT,
    );

    const kind = sessionKindOf(spec);
    const nowSec = this.nowSeconds();
    const latest = latestBarOf(kind, nowSec);
    if (!latest) return [];

    const toSec = to ? toUnixSeconds(to) : Number.POSITIVE_INFINITY;
    const fromSec = from ? toUnixSeconds(from) : Number.NEGATIVE_INFINITY;
    // Sesión más reciente que puede tener velas: la de "ahora" o la de `to`, la que sea anterior.
    // En intradía es la sesión que contiene a `to`; en velas diarias o mayores, cuyo `time` son
    // las 00:00 UTC de la fecha de la sesión, es la última fecha con `time <= to`.
    let startDay = latest.dayIndex;
    if (Number.isFinite(toSec)) {
      const toDay = isIntraday(interval)
        ? sessionDayAt(kind, toSec)
        : Math.floor(toSec / DAY_SECONDS);
      startDay = Math.min(startDay, toDay);
    }

    const ctx = {
      spec,
      kind,
      model: this.modelOf(spec),
      lastMinute: latest.minute,
      toSec,
      fromSec,
      maxCandles,
    };
    const newestFirst = isIntraday(interval)
      ? this.intradayCandles(ctx, INTRADAY_SECONDS[interval] as number, startDay)
      : this.periodCandles(ctx, interval, startDay);
    return newestFirst.reverse();
  }

  private nowSeconds(): number {
    return Math.floor(clockToMs(this.now()) / 1000);
  }

  private find(symbol: string): MockInstrumentSpec | undefined {
    return MOCK_CATALOG.find((spec) => spec.symbol === symbol);
  }

  private modelOf(spec: MockInstrumentSpec): PriceModel {
    let model = this.models.get(spec.symbol);
    if (!model) {
      model = new PriceModel(spec);
      this.models.set(spec.symbol, model);
    }
    return model;
  }

  private quoteOf(spec: MockInstrumentSpec, nowSec: number): Quote | undefined {
    const kind = sessionKindOf(spec);
    const latest = latestBarOf(kind, nowSec);
    if (!latest) return undefined;
    const model = this.modelOf(spec);
    const startMinute = latest.session.startSec / 60;
    // Datos de la sesión hasta la barra actual: el cierre es el precio y el resto, el día en curso.
    const today = model.aggregate(
      startMinute,
      latest.minute + 1,
      startMinute,
      sessionMinutes(latest.session),
    );

    const previousDay = previousSessionDay(kind, latest.dayIndex);
    const previousSession = previousDay === undefined ? undefined : sessionOnDay(kind, previousDay);
    const previousClose = previousSession
      ? model.closeAt(previousSession.endSec / 60 - 1)
      : today.open;
    const change = roundTo(today.close - previousClose, spec.decimals);

    return {
      symbol: spec.symbol,
      price: today.close,
      change,
      changePercent: roundTo((change / previousClose) * 100, 4),
      volume: today.volume,
      previousClose,
      dayHigh: today.high,
      dayLow: today.low,
      // Con solo velas diarias, la cotización se fecha en la sesión (00:00 UTC), como la vela.
      updatedAt:
        kind === 'europe'
          ? new Date(latest.dayIndex * DAY_SECONDS * 1000).toISOString()
          : new Date(Math.min(nowSec, latest.session.endSec) * 1000).toISOString(),
    };
  }

  /**
   * Vela diaria agregada de un día de sesión, con las barras hasta `lastMinute`. `undefined` si no
   * hay sesión ese día o todavía no ha empezado. Los días completos se guardan en caché.
   */
  private dailyOhlcv(
    spec: MockInstrumentSpec,
    kind: SessionKind,
    model: PriceModel,
    dayIndex: number,
    lastMinute: number,
  ): Ohlcv | undefined {
    const session = sessionOnDay(kind, dayIndex);
    if (!session) return undefined;
    const startMinute = session.startSec / 60;
    if (startMinute > lastMinute) return undefined;
    const endMinute = session.endSec / 60;
    const toMinute = Math.min(endMinute, lastMinute + 1);
    const minutes = sessionMinutes(session);
    if (toMinute < endMinute) return model.aggregate(startMinute, toMinute, startMinute, minutes);

    const key = `${spec.symbol}|${dayIndex}`;
    let cached = this.dailyCache.get(key);
    if (!cached) {
      cached = model.aggregate(startMinute, endMinute, startMinute, minutes);
      if (this.dailyCache.size >= DAILY_CACHE_MAX) this.dailyCache.clear();
      this.dailyCache.set(key, cached);
    }
    return cached;
  }

  /** Velas intradía (de la más reciente a la más antigua), alineadas con el inicio de cada sesión. */
  private intradayCandles(ctx: CandlesContext, barSeconds: number, startDay: number): Candle[] {
    const out: Candle[] = [];
    for (let day = startDay; day >= HISTORY_START_DAY; day--) {
      const session = sessionOnDay(ctx.kind, day);
      if (!session) continue;
      if (session.endSec <= ctx.fromSec) break;
      const startMinute = session.startSec / 60;
      const count = Math.ceil((session.endSec - session.startSec) / barSeconds);
      for (let k = count - 1; k >= 0; k--) {
        const time = session.startSec + k * barSeconds;
        if (time > ctx.toSec || time / 60 > ctx.lastMinute) continue;
        if (time < ctx.fromSec) return out;
        const fromMinute = time / 60;
        const toMinute = Math.min(
          (time + barSeconds) / 60,
          session.endSec / 60,
          ctx.lastMinute + 1,
        );
        out.push({
          time,
          ...ctx.model.aggregate(fromMinute, toMinute, startMinute, sessionMinutes(session)),
        });
        if (out.length >= ctx.maxCandles) return out;
      }
    }
    return out;
  }

  /** Velas diarias, semanales o mensuales (de la más reciente a la más antigua). */
  private periodCandles(ctx: CandlesContext, interval: Timeframe, startDay: number): Candle[] {
    const out: Candle[] = [];
    // Las velas de 1d, 1w y 1M llevan la fecha de la sesión (00:00 UTC): `from` se compara por día.
    const fromDaySec = Math.floor(ctx.fromSec / DAY_SECONDS) * DAY_SECONDS;
    for (const period of this.periodsDescending(interval, startDay)) {
      const time = period.startDay * DAY_SECONDS;
      if (time > ctx.toSec) continue;
      if (time < fromDaySec) break;
      const parts: Ohlcv[] = [];
      for (let day = period.startDay; day < period.endDay; day++) {
        const part = this.dailyOhlcv(ctx.spec, ctx.kind, ctx.model, day, ctx.lastMinute);
        if (part) parts.push(part);
      }
      const merged = combine(parts);
      if (!merged) continue;
      out.push({ time, ...merged });
      if (out.length >= ctx.maxCandles) break;
    }
    return out;
  }

  /** Periodos de un día, una semana (desde el lunes) o un mes, del más reciente al más antiguo. */
  private *periodsDescending(interval: Timeframe, startDay: number): Generator<Period> {
    if (interval === '1d') {
      for (let day = startDay; day >= HISTORY_START_DAY; day--) {
        yield { startDay: day, endDay: day + 1 };
      }
    } else if (interval === '1w') {
      const monday = (day: number) => day - ((weekdayOf(day) + 6) % 7);
      for (let day = monday(startDay); day + 7 > HISTORY_START_DAY; day -= 7) {
        yield { startDay: day, endDay: day + 7 };
      }
    } else {
      let { year, month } = ymdOf(startDay);
      for (;;) {
        const first = dayOfYmd(year, month, 1);
        if (dayOfYmd(year, month + 1, 1) <= HISTORY_START_DAY) return;
        yield { startDay: first, endDay: dayOfYmd(year, month + 1, 1) };
        month -= 1;
        if (month === 0) {
          month = 12;
          year -= 1;
        }
      }
    }
  }
}

/** Datos compartidos por los generadores de velas de una misma consulta. */
interface CandlesContext {
  spec: MockInstrumentSpec;
  kind: SessionKind;
  model: PriceModel;
  /** Índice de la última barra de 1 minuto que existe "ahora". */
  lastMinute: number;
  toSec: number;
  fromSec: number;
  maxCandles: number;
}
