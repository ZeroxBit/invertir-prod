import {
  MAX_SYMBOLS_PER_REQUEST,
  MAX_WS_SUBSCRIPTIONS,
  isValidSymbol,
  normalizeSymbol,
} from '@invertir/shared';

/** Resultado de validar la carga de `subscribe` o `unsubscribe`. */
export type SymbolsParseResult = { ok: true; symbols: string[] } | { ok: false; message: string };

const fail = (message: string): SymbolsParseResult => ({ ok: false, message });

/**
 * Valida la carga de `subscribe` y `unsubscribe` (`{ symbols: string[] }`):
 *
 * - debe ser un objeto con `symbols`, una lista de como mucho `MAX_SYMBOLS_PER_REQUEST` símbolos;
 * - cada símbolo se normaliza (`normalizeSymbol`) y debe ser válido (`isValidSymbol`);
 * - los repetidos se quitan, conservando el orden.
 *
 * Una lista vacía es válida (no hace nada).
 */
export function parseSymbolsPayload(payload: unknown): SymbolsParseResult {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return fail('El mensaje debe ser un objeto con la forma { "symbols": ["AAPL", "EUR/USD"] }');
  }
  const { symbols } = payload as { symbols?: unknown };
  if (!Array.isArray(symbols)) {
    return fail('"symbols" debe ser una lista de símbolos, por ejemplo ["AAPL", "EUR/USD"]');
  }
  if (symbols.length > MAX_SYMBOLS_PER_REQUEST) {
    return fail(`"symbols" admite como máximo ${MAX_SYMBOLS_PER_REQUEST} símbolos por mensaje`);
  }

  const normalized: string[] = [];
  for (const [index, item] of symbols.entries()) {
    const symbol = typeof item === 'string' ? normalizeSymbol(item) : undefined;
    if (!isValidSymbol(symbol)) {
      return fail(
        `El símbolo número ${index + 1} no es válido: usa de 1 a 20 caracteres (letras, números, ".", "/" y "-"), por ejemplo AAPL, BRK.B o EUR/USD`,
      );
    }
    normalized.push(symbol);
  }
  return { ok: true, symbols: [...new Set(normalized)] };
}

/** Mensaje de error al superar el máximo de suscripciones de una conexión. */
export const TOO_MANY_SUBSCRIPTIONS_MESSAGE = `Una conexión puede estar suscrita como máximo a ${MAX_WS_SUBSCRIPTIONS} símbolos`;
