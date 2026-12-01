import {
  isValidSymbol,
  normalizeSymbol,
  type Candle,
  type Quote,
  type Timeframe,
  type Instrument,
  type InstrumentSummary,
} from '@invertir/shared';

import { MarketDataError } from '../errors';
import { isIrishListed } from '../ireland';
import type { GetCandlesOptions, MarketDataProvider } from '../provider';

/** Contexto de un fallo parcial de {@link RoutingMarketDataProvider.getQuotes}. */
export interface ProviderErrorContext {
  /** Nombre del proveedor que falló (`name` del proveedor, por ejemplo `alphavantage`). */
  provider: string;
  /** Símbolos que se le habían pedido a ese proveedor. */
  symbols: string[];
}

/** Función que recibe los fallos de un proveedor cuando el otro sí pudo responder. */
export type ProviderErrorHandler = (error: unknown, context: ProviderErrorContext) => void;

/** Opciones de {@link RoutingMarketDataProvider}. */
export interface RoutingMarketDataProviderOptions {
  /** Proveedor principal (Twelve Data): todo lo que no sea un valor irlandés de la lista curada. */
  primary: MarketDataProvider;
  /**
   * Proveedor de los valores irlandeses (Alpha Vantage). Si falta (no hay clave), esos valores no
   * aparecen en el catálogo ni en la búsqueda, `getQuotes` los omite y `getCandles` falla con
   * `not_found`.
   */
  irish?: MarketDataProvider;
  /**
   * Se llama cuando un proveedor falla en `getQuotes` y el otro sí responde (se devuelven las
   * cotizaciones del que funciona). Por defecto, un `console.warn` con el proveedor y el código del
   * error, sin datos sensibles. Si lanza una excepción, se ignora.
   */
  onError?: ProviderErrorHandler;
}

/** Aviso por defecto: nombra el proveedor y el error, nunca claves ni cabeceras. */
function warnProviderError(error: unknown, context: ProviderErrorContext): void {
  // Un `MarketDataError` ya trae un mensaje sin secretos; de cualquier otro error solo se da el tipo.
  const reason =
    error instanceof MarketDataError
      ? `${error.code}: ${error.message}`
      : error instanceof Error
        ? error.name
        : 'error desconocido';
  console.warn(
    `[market-data] ${context.provider} falló al pedir ${context.symbols.length} cotización(es); ` +
      `se devuelven las del otro proveedor (${reason})`,
  );
}

/** Sin la parte de bolsa de un símbolo europeo: `CSPX.L` → `CSPX`. */
function baseTicker(symbol: string): string {
  const dot = symbol.lastIndexOf('.');
  return dot > 0 ? symbol.slice(0, dot) : symbol;
}

/** Espera a todas las promesas y, si alguna falló, lanza el primer error (en orden). */
async function allOrThrow<T extends readonly Promise<unknown>[]>(
  promises: T,
): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
  const settled = await Promise.allSettled(promises);
  for (const result of settled) {
    if (result.status === 'rejected') throw result.reason;
  }
  return settled.map((r) => (r as PromiseFulfilledResult<unknown>).value) as {
    [K in keyof T]: Awaited<T[K]>;
  };
}

/**
 * Proveedor compuesto del modo `live`: reparte cada petición entre Twelve Data (acciones y ETF de
 * EE.UU., divisas y cripto) y Alpha Vantage (solo los valores irlandeses de la lista curada, ver
 * {@link isIrishListed}).
 *
 * - `getQuotes` tolera el fallo de un proveedor: devuelve las cotizaciones del otro y avisa con
 *   `onError`. Así, si Alpha Vantage agota su cupo diario, las cotizaciones de EE.UU. siguen
 *   llegando. Si fallan todos los proveedores consultados, lanza el primer error.
 * - El resto de los métodos propagan el error del proveedor tal cual.
 */
export class RoutingMarketDataProvider implements MarketDataProvider {
  readonly name = 'live';

  private readonly primary: MarketDataProvider;
  private readonly irish: MarketDataProvider | undefined;
  private readonly onError: ProviderErrorHandler;

  constructor(options: RoutingMarketDataProviderOptions) {
    this.primary = options.primary;
    this.irish = options.irish;
    this.onError = options.onError ?? warnProviderError;
  }

  /**
   * Catálogo del proveedor principal más la lista curada de valores irlandeses (si hay proveedor
   * irlandés). Sin símbolos repetidos.
   */
  async listInstruments(): Promise<Instrument[]> {
    const [primary, irish] = await allOrThrow([
      this.primary.listInstruments(),
      this.irish ? this.irish.listInstruments() : Promise.resolve([]),
    ] as const);
    const merged = new Map<string, Instrument>();
    // El proveedor principal nunca debe aportar valores irlandeses: los manda el irlandés.
    for (const instrument of primary) {
      if (!isIrishListed(instrument.symbol)) merged.set(instrument.symbol, instrument);
    }
    for (const instrument of irish) merged.set(instrument.symbol, instrument);
    return [...merged.values()];
  }

  /**
   * Une los resultados de ambos proveedores. Los valores irlandeses van primero si coinciden
   * exactamente con la búsqueda: con el símbolo completo (`CSPX.L`) o sin la bolsa (`CSPX`). El
   * resto, en el orden de relevancia de cada proveedor (primero el principal).
   */
  async searchInstruments(query: string, limit?: number): Promise<InstrumentSummary[]> {
    const [primary, irish] = await allOrThrow([
      this.primary.searchInstruments(query, limit),
      this.irish ? this.irish.searchInstruments(query, limit) : Promise.resolve([]),
    ] as const);

    const wanted = normalizeSymbol(query);
    const isExact = (result: InstrumentSummary) =>
      result.symbol === wanted || baseTicker(result.symbol) === wanted;
    const exactIrish = irish.filter(isExact);
    const otherIrish = irish.filter((result) => !isExact(result));

    const merged = new Map<string, InstrumentSummary>();
    for (const result of [
      ...exactIrish,
      ...primary.filter((r) => !isIrishListed(r.symbol)),
      ...otherIrish,
    ]) {
      if (!merged.has(result.symbol)) merged.set(result.symbol, result);
    }
    const results = [...merged.values()];
    return limit === undefined ? results : results.slice(0, limit);
  }

  /**
   * Reparte los símbolos por proveedor y devuelve las cotizaciones en el orden pedido. Los
   * símbolos irlandeses se omiten si no hay proveedor irlandés. No llama a un proveedor al que no
   * le toca ningún símbolo.
   *
   * Si un proveedor falla pero otro responde, devuelve lo que se pudo obtener y avisa del fallo con
   * `onError`. Si fallan todos los proveedores consultados, lanza el primer error (el del
   * principal, si falló) y avisa de los demás con `onError`.
   */
  async getQuotes(symbols: string[]): Promise<Quote[]> {
    const requested = [...new Set(symbols.map(normalizeSymbol).filter(isValidSymbol))];
    const irishSymbols = requested.filter(isIrishListed);
    const otherSymbols = requested.filter((symbol) => !isIrishListed(symbol));

    const attempts: Array<{ provider: MarketDataProvider; symbols: string[] }> = [];
    if (otherSymbols.length > 0) attempts.push({ provider: this.primary, symbols: otherSymbols });
    if (this.irish && irishSymbols.length > 0) {
      attempts.push({ provider: this.irish, symbols: irishSymbols });
    }
    const settled = await Promise.allSettled(attempts.map((a) => a.provider.getQuotes(a.symbols)));

    const bySymbol = new Map<string, Quote>();
    const failures: Array<{ error: unknown; context: ProviderErrorContext }> = [];
    settled.forEach((result, i) => {
      const attempt = attempts[i] as (typeof attempts)[number];
      if (result.status === 'fulfilled') {
        for (const quote of result.value) bySymbol.set(quote.symbol, quote);
      } else {
        failures.push({
          error: result.reason,
          context: { provider: attempt.provider.name, symbols: attempt.symbols },
        });
      }
    });

    // Si no respondió ninguno, el primer error se lanza y el resto se notifica; si respondió al
    // menos uno, todos los fallos se notifican y se devuelve lo obtenido.
    const allFailed = failures.length > 0 && failures.length === attempts.length;
    const thrown = allFailed ? failures[0] : undefined;
    const notified = allFailed ? failures.slice(1) : failures;
    for (const failure of notified) this.notify(failure.error, failure.context);
    if (thrown) throw thrown.error;

    return requested.flatMap((symbol) => bySymbol.get(symbol) ?? []);
  }

  /** Avisa de un fallo sin permitir que un `onError` defectuoso rompa la respuesta. */
  private notify(error: unknown, context: ProviderErrorContext): void {
    try {
      this.onError(error, context);
    } catch {
      // Un manejador de errores que falla no debe tumbar las cotizaciones que sí se obtuvieron.
    }
  }

  /**
   * Velas del símbolo, del proveedor que le toca. De los valores irlandeses solo hay velas
   * diarias, semanales y mensuales (el intradía falla con `plan`).
   *
   * @throws {MarketDataError} `not_found` si el símbolo es irlandés y no hay proveedor irlandés.
   */
  async getCandles(
    symbol: string,
    interval: Timeframe,
    opts?: GetCandlesOptions,
  ): Promise<Candle[]> {
    if (!isIrishListed(symbol)) return this.primary.getCandles(symbol, interval, opts);
    if (!this.irish) {
      throw new MarketDataError(
        'not_found',
        'No hay proveedor configurado para los ETF irlandeses (falta la clave de Alpha Vantage)',
      );
    }
    return this.irish.getCandles(symbol, interval, opts);
  }
}
