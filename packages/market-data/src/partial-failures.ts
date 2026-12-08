import { MarketDataError, type MarketDataErrorCode } from './errors';
import type { ProviderErrorContext, ProviderErrorHandler } from './provider';

/**
 * Códigos tras los cuales no merece la pena seguir pidiendo: las siguientes peticiones fallarían
 * igual (sin cupo, clave inválida o límite por minuto que la espera no resolvió) y gastarían cuota.
 * El resto (`not_found`, `bad_request`, `plan`, `network`, `provider`) se considera propio de la
 * petición que falló y se sigue con las demás.
 */
const STOP_CODES: ReadonlySet<MarketDataErrorCode> = new Set([
  'budget_exhausted',
  'auth',
  'rate_limit',
]);

/** Indica si, tras este error, hay que dejar de pedir cotizaciones. */
export function stopsRequests(error: MarketDataError): boolean {
  return STOP_CODES.has(error.code);
}

/** Fallo de la petición de uno o varios símbolos dentro de un `getQuotes`. */
export interface QuoteFailure {
  error: MarketDataError;
  /** Símbolos que se quedaron sin cotización por este fallo (incluidos los que ya no se pidieron). */
  symbols: string[];
}

/** Máximo de símbolos que se nombran en el aviso por defecto. */
const MAX_LISTED_SYMBOLS = 10;

/**
 * Aviso por defecto de un fallo parcial: nombra el proveedor, los símbolos y el error. Un
 * `MarketDataError` ya trae un mensaje sin claves; de cualquier otro error solo se da el tipo.
 */
export function warnQuoteFailure(error: unknown, context: ProviderErrorContext): void {
  const listed = context.symbols.slice(0, MAX_LISTED_SYMBOLS).join(', ');
  const symbols = context.symbols.length > MAX_LISTED_SYMBOLS ? `${listed}, ...` : listed;
  const reason =
    error instanceof MarketDataError
      ? `${error.code}: ${error.message}`
      : error instanceof Error
        ? error.name
        : 'error desconocido';
  console.warn(
    `[market-data] ${context.provider}: sin cotización para ${context.symbols.length} ` +
      `símbolo(s) (${symbols}); ${reason}`,
  );
}

/** Avisa de un fallo sin permitir que un manejador defectuoso rompa la respuesta. */
export function notifyError(
  handler: ProviderErrorHandler,
  error: unknown,
  context: ProviderErrorContext,
): void {
  try {
    handler(error, context);
  } catch {
    // Un manejador de errores que falla no debe tumbar las cotizaciones que sí se obtuvieron.
  }
}

/**
 * Cierra un `getQuotes` tolerante a fallos parciales.
 *
 * - Sin fallos, no hace nada.
 * - Si se obtuvo alguna cotización, avisa de todos los fallos con `onError` y el llamador devuelve
 *   lo obtenido.
 * - Si no se obtuvo ninguna, lanza el error más relevante (primero los que cortan, que explican por
 *   qué no se siguió pidiendo; después, el primero) y avisa de los demás.
 *
 * `failures` solo debe llevar fallos reales: los símbolos que no existen se omiten antes, sin
 * contarlos como fallo (si todo fueron «no existe», el resultado es una lista vacía).
 */
export function settleQuoteFailures(
  provider: string,
  failures: readonly QuoteFailure[],
  obtained: number,
  onError: ProviderErrorHandler,
): void {
  if (failures.length === 0) return;
  const thrown =
    obtained === 0 ? (failures.find((f) => stopsRequests(f.error)) ?? failures[0]) : undefined;
  for (const failure of failures) {
    if (failure === thrown) continue;
    notifyError(onError, failure.error, { provider, symbols: [...failure.symbols] });
  }
  if (thrown) throw thrown.error;
}
