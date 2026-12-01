import { IRISH_ETFS, isIrishListed } from '@invertir/market-data';

/** Proveedores de datos de mercado que el worker sabe usar. */
export type ProviderChoice = 'mock' | 'twelvedata' | 'live';

/** Resultado de {@link computeTrackedSymbols}. */
export interface TrackedSymbolsResult {
  /** Símbolos seguidos: los pedidos más, si procede, los ETF irlandeses. Sin repetidos. */
  symbols: string[];
  /** Avisos para el log de arranque. */
  warnings: string[];
}

/**
 * Símbolos que sigue el worker: los de `TRACKED_SYMBOLS` más, si `TRACK_IRISH_ETFS` está activo,
 * todos los ETF irlandeses de la lista curada (CSPX.L, VUAA.L...).
 *
 * Los irlandeses solo se pueden servir con `mock` y `live` (Alpha Vantage). Con `twelvedata`
 * se descartan, también los que se hayan escrito a mano, porque Twelve Data no los cotiza y
 * pedirlos gastaría créditos para nada.
 */
export function computeTrackedSymbols(
  requested: readonly string[],
  trackIrishEtfs: boolean,
  provider: ProviderChoice,
): TrackedSymbolsResult {
  const warnings: string[] = [];
  const symbols: string[] = [];
  const add = (symbol: string) => {
    if (!symbols.includes(symbol)) symbols.push(symbol);
  };

  const irishDisabled = provider === 'twelvedata';
  for (const symbol of requested) {
    if (irishDisabled && isIrishListed(symbol)) {
      warnings.push(
        `${symbol} es un ETF irlandés y MARKET_DATA_PROVIDER=twelvedata no los sirve: se ignora ` +
          '(usa MARKET_DATA_PROVIDER=live con ALPHA_VANTAGE_API_KEY)',
      );
      continue;
    }
    add(symbol);
  }
  // Con twelvedata los irlandeses no se añaden (y no se avisa: es lo esperable con ese proveedor).
  if (trackIrishEtfs && !irishDisabled) {
    for (const entry of IRISH_ETFS) add(entry.instrument.symbol);
  }
  return { symbols, warnings };
}
