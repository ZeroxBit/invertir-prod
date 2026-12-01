import { INDEX_PROXIES, type InstrumentType } from '@invertir/shared';

/** Nombre en español de cada tipo de instrumento. */
export const INSTRUMENT_TYPE_LABELS: Readonly<Record<InstrumentType, string>> = {
  stock: 'Acción',
  index: 'Índice',
  etf: 'ETF',
  forex: 'Divisa',
  crypto: 'Criptomoneda',
  commodity: 'Materia prima',
  bond: 'Bono',
};

/** Nombre del índice que replica un ETF de `INDEX_PROXIES` (`SPY` → `S&P 500`), o `undefined`. */
export function indexProxyName(symbol: string): string | undefined {
  return Object.hasOwn(INDEX_PROXIES, symbol) ? INDEX_PROXIES[symbol] : undefined;
}
