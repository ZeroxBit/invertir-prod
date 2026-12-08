import {
  MarketDataError,
  type GetCandlesOptions,
  type MarketDataProvider,
} from '@invertir/market-data';
import type { Candle, Instrument, InstrumentSummary, Quote, Timeframe } from '@invertir/shared';

/** Cómo falla un ETF: `definitive` (`not_found`) o `transient` (error reintentable del proveedor). */
export type BrokenKind = 'definitive' | 'transient';

/** Lo que comparten todos los «procesos» del worker: el cupo diario de Alpha Vantage y los ETF rotos. */
export interface AlphaVantageWorld {
  /** Cada petición a Alpha Vantage, en orden (una por símbolo, como en el plan gratuito). */
  readonly requests: string[];
  /** ETF que siempre fallan, y cómo. */
  readonly broken: Map<string, BrokenKind>;
  /**
   * Peticiones que Alpha Vantage atiende (25 al día en el plan gratuito): a partir de ahí contesta
   * `budget_exhausted` (la petición rechazada también cuenta en `requests`). Sin valor, sin límite.
   */
  quota: number | undefined;
}

export function createAlphaVantageWorld(): AlphaVantageWorld {
  return { requests: [], broken: new Map(), quota: undefined };
}

/** Errores tras los cuales el adaptador deja de pedir (el resto de peticiones fallaría igual). */
const STOP_CODES = new Set(['budget_exhausted', 'auth', 'rate_limit']);

/**
 * Simula el adaptador de Alpha Vantage tal como se comporta en el worker: UNA petición por símbolo
 * (la serie diaria), que se guarda en MEMORIA del proceso y comparten `getQuotes` y `getCandles`;
 * `getQuotes` omite el ETF que falla y devuelve los demás (si no obtiene ninguna y hubo un fallo que
 * no sea `not_found`, lanza el que cortó o el primero; con un solo símbolo, el suyo). `budget_exhausted`,
 * `auth` y `rate_limit` cortan: no se piden más símbolos, pero los de la caché se siguen sirviendo.
 * Un reinicio del worker es una instancia
 * nueva con la caché vacía, mientras el cupo (`world.requests`) sigue siendo el del día.
 *
 * Los datos salen de otro proveedor (el mock).
 */
export class AlphaVantageSim implements MarketDataProvider {
  readonly name = 'alphavantage-sim';
  private readonly cache = new Set<string>();

  constructor(
    private readonly inner: MarketDataProvider,
    private readonly world: AlphaVantageWorld,
    private readonly maxCandles = 60,
  ) {}

  listInstruments(): Promise<Instrument[]> {
    return this.inner.listInstruments();
  }

  searchInstruments(query: string, limit?: number): Promise<InstrumentSummary[]> {
    return this.inner.searchInstruments(query, limit);
  }

  async getQuotes(symbols: string[]): Promise<Quote[]> {
    const quotes: Quote[] = [];
    const failures: MarketDataError[] = [];
    let stop: MarketDataError | undefined;
    for (const symbol of symbols) {
      if (stop && !this.cache.has(symbol)) continue;
      try {
        this.fetchSeries(symbol);
      } catch (error) {
        // `not_found` se omite sin más; cualquier otro fallo omite el ETF y sigue con los demás.
        if (!(error instanceof MarketDataError)) throw error;
        if (error.code === 'not_found') continue;
        failures.push(error);
        if (STOP_CODES.has(error.code)) stop = error;
        continue;
      }
      quotes.push(...(await this.inner.getQuotes([symbol])));
    }
    // Sin ninguna cotización y con algún fallo que no sea `not_found`, lanza el que cortó o el primero.
    if (quotes.length === 0 && failures.length > 0) throw stop ?? (failures[0] as MarketDataError);
    return quotes;
  }

  async getCandles(
    symbol: string,
    interval: Timeframe,
    opts?: GetCandlesOptions,
  ): Promise<Candle[]> {
    this.fetchSeries(symbol);
    const limit = Math.min(opts?.limit ?? this.maxCandles, this.maxCandles);
    return this.inner.getCandles(symbol, interval, { ...opts, limit });
  }

  private fetchSeries(symbol: string): void {
    if (this.cache.has(symbol)) return;
    this.world.requests.push(symbol);
    if (this.world.quota !== undefined && this.world.requests.length > this.world.quota) {
      throw new MarketDataError('budget_exhausted', 'cupo diario agotado (simulado)');
    }
    const kind = this.world.broken.get(symbol);
    if (kind === 'definitive') {
      throw new MarketDataError('not_found', `${symbol} no existe (simulado)`);
    }
    if (kind === 'transient') {
      throw new MarketDataError('provider', 'Invalid API call. Please retry (simulado)', {
        retryable: true,
      });
    }
    this.cache.add(symbol);
  }
}
