import { isRecord, toText } from '../internal/http';

/** Una empresa del archivo de tickers de la SEC. */
export interface TickerEntry {
  /** Número CIK de 10 dígitos con ceros a la izquierda. */
  cik: string;
  /** Ticker tal como lo escribe la SEC (por ejemplo, `BRK-B`). */
  secTicker: string;
  /** Símbolo canónico de la plataforma (por ejemplo, `BRK.B`). */
  symbol: string;
  /** Nombre de la empresa según la SEC. */
  title: string;
}

/** Da a un CIK el formato de la SEC: 10 dígitos con ceros a la izquierda. `undefined` si no es válido. */
export function padCik(cik: number | string): string | undefined {
  const digits = String(cik).trim();
  if (!/^\d{1,10}$/.test(digits)) return undefined;
  return digits.padStart(10, '0');
}

/**
 * Convierte un símbolo (de la plataforma o de la SEC) a su forma canónica: sin espacios, en
 * mayúsculas y con punto para las clases de acciones. La SEC escribe `BRK-B`; la plataforma,
 * `BRK.B`: ambas se resuelven al mismo símbolo.
 */
export function canonicalSymbol(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase().replace(/-/g, '.');
}

/**
 * Mapa de tickers de la SEC → CIK. Las búsquedas aceptan el símbolo canónico (`BRK.B`) o el de la
 * SEC (`BRK-B`), en mayúsculas o minúsculas.
 */
export class TickerMap {
  private readonly bySymbol = new Map<string, TickerEntry>();

  /** Construye el mapa a partir del JSON de `company_tickers.json` (`{ "0": { cik_str, ticker, title } }`). */
  constructor(raw: unknown) {
    const rows = Array.isArray(raw) ? raw : isRecord(raw) ? Object.values(raw) : [];
    for (const row of rows) {
      if (!isRecord(row)) continue;
      const secTicker = toText(row.ticker);
      const cik = row.cik_str === undefined ? undefined : padCik(row.cik_str as number | string);
      if (secTicker === undefined || cik === undefined) continue;
      const symbol = canonicalSymbol(secTicker);
      // Si un símbolo aparece dos veces, gana la primera fila (la SEC las ordena por relevancia).
      if (this.bySymbol.has(symbol)) continue;
      this.bySymbol.set(symbol, {
        cik,
        secTicker: secTicker.toUpperCase(),
        symbol,
        title: toText(row.title) ?? '',
      });
    }
  }

  /** Número de símbolos del mapa. */
  get size(): number {
    return this.bySymbol.size;
  }

  /** Busca un símbolo; `undefined` si la SEC no lo conoce. */
  get(symbol: string): TickerEntry | undefined {
    return this.bySymbol.get(canonicalSymbol(symbol));
  }

  /** CIK de 10 dígitos de un símbolo; `undefined` si la SEC no lo conoce. */
  cikFor(symbol: string): string | undefined {
    return this.get(symbol)?.cik;
  }
}

/**
 * Tabla curada de CIK predecesores, por símbolo canónico. Cuando una empresa cambia de registro en
 * la SEC (reorganización con una nueva sociedad matriz), el historial de estados financieros queda
 * en el CIK anterior. `normalizeFacts` fusiona los hechos de todos.
 *
 * - `XOM`: desde 2026 cotiza ExxonMobil Holdings Corporation (CIK 0002115436, con datos desde junio
 *   de 2026); el historial está en Exxon Mobil Corporation (CIK 0000034088, hasta marzo de 2026).
 *
 * Se mantiene a mano: añade una entrada cuando una acción relevante tenga este problema.
 */
export const PREDECESSOR_CIKS: Readonly<Record<string, readonly string[]>> = {
  XOM: ['0000034088'],
};

/** CIK predecesores de un símbolo (vacío si no tiene). */
export function predecessorCiks(symbol: string): readonly string[] {
  return PREDECESSOR_CIKS[canonicalSymbol(symbol)] ?? [];
}
