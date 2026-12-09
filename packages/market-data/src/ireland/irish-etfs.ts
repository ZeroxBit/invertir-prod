import { normalizeSymbol, type Instrument } from '@invertir/shared';

/** Entrada de la lista curada de valores irlandeses. */
export interface IrishEtfEntry {
  /** Instrumento con el símbolo canónico de la plataforma (por ejemplo, `CSPX.L`). */
  readonly instrument: Readonly<Instrument>;
  /** Símbolo en Alpha Vantage (por ejemplo, `CSPX.LON`). */
  readonly providerSymbol: string;
}

/**
 * Mensaje de los errores `plan` por pedir velas intradía de un valor que solo tiene velas diarias.
 */
export const DAILY_ONLY_MESSAGE =
  'Solo hay velas diarias para este instrumento (los ETF irlandeses de Londres y Xetra no tienen datos intradía)';

/**
 * Crea una entrada de la lista curada. Acepta Londres (`LSE`, MIC `XLON`) y Xetra (`XETRA`, MIC
 * `XETR`): hoy no hay ningún ETF de Xetra en la lista, pero la capacidad se conserva (y se prueba
 * con entradas inventadas).
 */
export function defineIrishEtf(
  symbol: string,
  name: string,
  exchange: 'LSE' | 'XETRA',
  currency: string,
  isin: string,
  providerSymbol: string,
): IrishEtfEntry {
  return Object.freeze({
    instrument: Object.freeze({
      symbol,
      name,
      exchange,
      type: 'etf' as const,
      currency,
      country: 'Ireland',
      isin,
      micCode: exchange === 'LSE' ? 'XLON' : 'XETR',
    }),
    providerSymbol,
  });
}

const etf = defineIrishEtf;

/**
 * Lista curada de ETF UCITS domiciliados en Irlanda (ISIN `IE…`) que cotizan en Londres (la lista
 * admite también Xetra, ver {@link defineIrishEtf}) y replican índices de EE.UU., globales o
 * globales sin EE.UU. (`EXUS.L`). Es la ÚNICA fuente de Alpha Vantage: como esa API no da el ISIN,
 * la lista curada es lo que permite saber qué valores son irlandeses. Son 8 y cada uno cuesta una de
 * las 25 peticiones diarias de Alpha Vantage.
 *
 * `SXR8.DE` (iShares Core S&P 500 en Xetra) se retiró: es el mismo fondo que `CSPX.L` (mismo ISIN,
 * `IE00B5BMR087`) en otra bolsa. En su lugar entró `EXUS.L`, la línea de Londres en dólares del
 * Xtrackers MSCI World ex USA (la de Xetra, `EXUS.DE`, cotiza en euros y no está en la lista).
 *
 * Las empresas irlandesas que cotizan en EE.UU. (ACN, MDT, LIN…) no están aquí: van por Twelve
 * Data, en tiempo real.
 *
 * Divisas: `EQQQ.L` cotiza en `GBX`, es decir, en PENIQUES (1 GBP = 100 GBX), no en libras; sus
 * precios (por ejemplo, 50 000) son peniques. `VUSA.L` cotiza en `GBP`.
 */
export const IRISH_ETFS: readonly IrishEtfEntry[] = Object.freeze([
  etf(
    'CSPX.L',
    'iShares Core S&P 500 UCITS ETF USD (Acc)',
    'LSE',
    'USD',
    'IE00B5BMR087',
    'CSPX.LON',
  ),
  etf(
    'VUAA.L',
    'Vanguard S&P 500 UCITS ETF (USD) Accumulating',
    'LSE',
    'USD',
    'IE00BFMXXD54',
    'VUAA.LON',
  ),
  etf(
    'VUSA.L',
    'Vanguard S&P 500 UCITS ETF (USD) Distributing',
    'LSE',
    'GBP',
    'IE00B3XXRP09',
    'VUSA.LON',
  ),
  etf(
    'IWDA.L',
    'iShares Core MSCI World UCITS ETF USD (Acc)',
    'LSE',
    'USD',
    'IE00B4L5Y983',
    'IWDA.LON',
  ),
  etf(
    'EQQQ.L',
    'Invesco EQQQ NASDAQ-100 UCITS ETF Dist',
    'LSE',
    'GBX', // peniques
    'IE0032077012',
    'EQQQ.LON',
  ),
  etf('CNDX.L', 'iShares NASDAQ 100 UCITS ETF USD (Acc)', 'LSE', 'USD', 'IE00B53SZB19', 'CNDX.LON'),
  etf(
    'VWRA.L',
    'Vanguard FTSE All-World UCITS ETF (USD) Accumulating',
    'LSE',
    'USD',
    'IE00BK5BQT80',
    'VWRA.LON',
  ),
  etf(
    'EXUS.L',
    'Xtrackers MSCI World ex USA UCITS ETF 1C',
    'LSE',
    'USD',
    'IE0006WW1TQ4',
    'EXUS.LON',
  ),
]);

const BY_SYMBOL: ReadonlyMap<string, IrishEtfEntry> = new Map(
  IRISH_ETFS.map((entry) => [entry.instrument.symbol, entry]),
);

/** Busca una entrada de la lista curada por símbolo canónico (se normaliza antes de buscar). */
export function getIrishEtf(symbol: string): IrishEtfEntry | undefined {
  return BY_SYMBOL.get(normalizeSymbol(symbol));
}

/**
 * Indica si un símbolo es un valor irlandés de la lista curada, es decir, si debe ir a Alpha
 * Vantage. Solo reconoce símbolos canónicos (`CSPX.L`), no los de Alpha Vantage (`CSPX.LON`).
 */
export function isIrishListed(symbol: string): boolean {
  return BY_SYMBOL.has(normalizeSymbol(symbol));
}

/**
 * Indica si de un instrumento hay velas intradía (`1m` a `4h`). De los valores irlandeses solo
 * hay velas diarias, semanales y mensuales.
 */
export function supportsIntraday(symbol: string): boolean {
  return !isIrishListed(symbol);
}

/** Copia del instrumento de una entrada, para que quien la reciba no pueda modificar la lista. */
export function cloneIrishInstrument(entry: IrishEtfEntry): Instrument {
  return { ...entry.instrument };
}
