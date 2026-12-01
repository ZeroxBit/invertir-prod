import { isValidSymbol, normalizeSymbol } from './symbols';

/**
 * Convierte un símbolo en un segmento de URL (`/instrumento/<slug>`). La barra (`/`) de los pares no
 * cabe en un segmento de ruta, así que se cambia por un guion bajo (`_`). Como `_` no pertenece al
 * alfabeto de {@link isValidSymbol}, la conversión es reversible sin ambigüedad con
 * {@link slugToSymbol}.
 *
 * @example
 * symbolToSlug('EUR/USD'); // 'EUR_USD'
 * symbolToSlug('BRK.B'); // 'BRK.B'
 * symbolToSlug('CSPX.L'); // 'CSPX.L'
 */
export function symbolToSlug(symbol: string): string {
  return symbol.replaceAll('/', '_');
}

/**
 * Convierte un segmento de URL en el símbolo canónico, o `null` si no corresponde a un símbolo
 * válido.
 *
 * Decodifica antes el texto por si llega codificado (`EUR%2FUSD` o `EUR%5FUSD`), cambia `_` por `/`,
 * normaliza (mayúsculas) y valida con {@link isValidSymbol}. Un texto con espacios es inválido (no
 * se "arregla" quitándolos, a diferencia de {@link normalizeSymbol}) y uno con una codificación rota
 * (`%E0%A4%A`) también.
 *
 * @example
 * slugToSymbol('EUR_USD'); // 'EUR/USD'
 * slugToSymbol('eur_usd'); // 'EUR/USD'
 * slugToSymbol('EUR%2FUSD'); // 'EUR/USD'
 * slugToSymbol('../x'); // null
 */
export function slugToSymbol(slug: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    return null;
  }
  if (/\s/.test(decoded)) {
    return null;
  }
  const symbol = normalizeSymbol(decoded.replaceAll('_', '/'));
  return isValidSymbol(symbol) ? symbol : null;
}
