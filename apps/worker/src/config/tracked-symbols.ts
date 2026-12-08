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

/** Un origen de seguimiento de la BD: favoritos, posiciones abiertas o instrumentos con alerta activa. */
export interface TrackingSource {
  /** Cómo se llama en los avisos del log (por ejemplo, `favorito`, `posición abierta`, `alerta activa`). */
  label: string;
  /** Símbolos de ese origen, en orden de prioridad. */
  symbols: readonly string[];
}

/**
 * Seguidos con los orígenes de la BD: los de la configuración (`TRACKED_SYMBOLS` más, si procede, los
 * ETF irlandeses) ∪ favoritos ∪ posiciones abiertas ∪ instrumentos con alerta activa. Sin repetidos y
 * conservando el orden: primero los de la configuración y después cada origen, en el orden dado.
 *
 * Con `twelvedata` los ETF irlandeses se descartan también si vienen de la BD (con aviso), por el
 * mismo motivo que en {@link computeTrackedSymbols}.
 *
 * @param base Seguidos de la configuración (`WorkerConfig.trackedSymbols`).
 */
export function withSources(
  base: readonly string[],
  sources: readonly TrackingSource[],
  provider: ProviderChoice,
): TrackedSymbolsResult {
  const symbols = [...base];
  const warnings: string[] = [];
  for (const source of sources) {
    for (const symbol of source.symbols) {
      if (provider === 'twelvedata' && isIrishListed(symbol)) {
        const warning =
          `${symbol} (${source.label}) es un ETF irlandés y MARKET_DATA_PROVIDER=twelvedata no los ` +
          'sirve: no se sigue (usa MARKET_DATA_PROVIDER=live con ALPHA_VANTAGE_API_KEY)';
        if (!warnings.includes(warning)) warnings.push(warning);
        continue;
      }
      if (!symbols.includes(symbol)) symbols.push(symbol);
    }
  }
  return { symbols, warnings };
}
