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

/** Contexto de un fallo notificado a un {@link ProviderErrorHandler}. */
export interface ProviderErrorContext {
  /** Nombre del proveedor que falló (su `name`, por ejemplo `alphavantage`). */
  provider: string;
  /** Símbolos que no se pudieron obtener por ese fallo. */
  symbols: string[];
}

/**
 * Función que recibe los fallos de cotizaciones que NO llegan al llamador como excepción porque
 * se devolvieron las cotizaciones que sí se pudieron obtener (ver {@link MarketDataProvider.getQuotes}).
 * El error es siempre un {@link MarketDataError} (con el mensaje ya sin claves) o, en el enrutador,
 * lo que lanzó el proveedor.
 */
export type ProviderErrorHandler = (error: unknown, context: ProviderErrorContext) => void;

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
   * Tolera fallos parciales: si la petición de algunos símbolos falla (red, 5xx, tiempo agotado,
   * respuesta inválida, cupo agotado...) pero se obtienen otros, devuelve los obtenidos y avisa de
   * los fallos con el `onError` del proveedor (por defecto, un `console.warn`); quien llama puede
   * detectar los que faltan comparando lo pedido con lo recibido. Tras un `budget_exhausted`,
   * `auth` o `rate_limit` deja de pedir (los siguientes fallarían igual). Solo lanza el error
   * si no se obtuvo NINGUNA cotización y hubo algún fallo que no fuera «el símbolo no existe».
   *
   * @param symbols Símbolos normalizados (por ejemplo, `AAPL` o `EUR/USD`).
   * @throws {MarketDataError} Si no se obtuvo ninguna cotización por un fallo del proveedor.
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
