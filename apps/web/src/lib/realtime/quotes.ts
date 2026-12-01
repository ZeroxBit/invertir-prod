import type { Quote } from '@invertir/shared';

/** Comprueba de forma laxa que un valor recibido por el WebSocket tenga la forma de un `Quote`. */
export function isQuote(value: unknown): value is Quote {
  if (typeof value !== 'object' || value === null) return false;
  const quote = value as Partial<Record<keyof Quote, unknown>>;
  return (
    typeof quote.symbol === 'string' &&
    quote.symbol !== '' &&
    typeof quote.price === 'number' &&
    Number.isFinite(quote.price) &&
    typeof quote.updatedAt === 'string'
  );
}

/** Instante de una cotización en milisegundos, o `-Infinity` si `updatedAt` no es una fecha válida. */
function quoteTime(quote: Pick<Quote, 'updatedAt'>): number {
  const time = Date.parse(quote.updatedAt);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/** `true` si la cotización `a` es estrictamente anterior a `b` (compara `updatedAt`). */
export function isOlderQuote(a: Pick<Quote, 'updatedAt'>, b: Pick<Quote, 'updatedAt'>): boolean {
  return quoteTime(a) < quoteTime(b);
}

/**
 * ¿Debe una cotización recibida sustituir a la que ya se tiene? No si es más antigua; si tiene el
 * mismo instante solo cuando cambia algún dato (así el estado inicial que reenvía el servidor al
 * reconectar no provoca renderizados inútiles).
 */
export function shouldReplaceQuote(current: Quote | undefined, incoming: Quote): boolean {
  if (!current) return true;
  if (isOlderQuote(incoming, current)) return false;
  if (isOlderQuote(current, incoming)) return true;
  return (
    incoming.price !== current.price ||
    incoming.change !== current.change ||
    incoming.changePercent !== current.changePercent ||
    incoming.volume !== current.volume ||
    incoming.dayHigh !== current.dayHigh ||
    incoming.dayLow !== current.dayLow
  );
}
