import type { Candle, Instrument, InstrumentSummary, Quote, Timeframe } from '@invertir/shared';

/** Opciones de {@link MarketDataProvider.getCandles}. */
export interface GetCandlesOptions {
  /** Inicio del rango (inclusive). Si se omite, se devuelven las últimas velas. */
  from?: Date;
  /** Fin del rango (inclusive). Si se omite, es el instante actual. */
  to?: Date;
  /**
   * Número máximo de velas (las más recientes del rango). Como máximo 5000
   * (`CANDLES_MAX_LIMIT`); si se omite, 500 o, con `from`, todo el rango hasta ese máximo.
   */
  limit?: number;
}

/**
 * Proveedor de datos de mercado. Todo el acceso a datos externos pasa por esta interfaz, de modo
 * que se pueda cambiar de proveedor o usar el mock sin tocar el resto de la aplicación.
 *
 * Los métodos lanzan {@link MarketDataError} cuando falla el proveedor.
 */
export interface MarketDataProvider {
  /** Nombre del proveedor (por ejemplo, `twelvedata` o `mock`). */
  readonly name: string;

  /**
   * Catálogo completo: acciones y ETF de EE.UU., pares de divisas y criptomonedas contra USD y,
   * con el proveedor irlandés, los ETF UCITS de la lista curada. Cada acción y ETF lleva el
   * `micCode` de su bolsa. Sin símbolos duplicados.
   */
  listInstruments(): Promise<Instrument[]>;

  /**
   * Busca instrumentos por símbolo o nombre, ordenados por relevancia.
   *
   * @param query Texto a buscar.
   * @param limit Número máximo de resultados.
   */
  searchInstruments(query: string, limit?: number): Promise<InstrumentSummary[]>;

  /**
   * Cotizaciones actuales, en el orden pedido. Omite los símbolos que no existan.
   *
   * @param symbols Símbolos normalizados (por ejemplo, `AAPL` o `EUR/USD`).
   */
  getQuotes(symbols: string[]): Promise<Quote[]>;

  /**
   * Velas de un instrumento, SIEMPRE en orden cronológico ascendente (la más antigua primero).
   * El `time` de cada vela sigue la convención de `@invertir/shared` (segundos Unix UTC; las
   * velas `1d`, `1w` y `1M` llevan las 00:00 UTC de la fecha de la sesión).
   *
   * @throws {MarketDataError} `not_found` si el símbolo no existe.
   */
  getCandles(symbol: string, interval: Timeframe, opts?: GetCandlesOptions): Promise<Candle[]>;
}
