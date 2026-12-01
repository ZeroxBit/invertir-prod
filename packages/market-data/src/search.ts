import { normalizeSymbol } from '@invertir/shared';

/**
 * Busca `query` en una lista local por símbolo y nombre, sin distinguir mayúsculas.
 *
 * Orden de relevancia: símbolo exacto, símbolo que empieza por el texto, nombre que empieza por
 * el texto, palabra del nombre que empieza por el texto, símbolo que contiene el texto y nombre
 * que contiene el texto; a igualdad de relevancia, el orden de la lista. Una consulta vacía no
 * devuelve nada.
 */
export function searchLocal<T>(
  items: readonly T[],
  query: string,
  limit: number,
  symbolOf: (item: T) => string,
  nameOf: (item: T) => string,
): T[] {
  const text = query.trim().toLowerCase();
  if (text === '') return [];
  const symbolText = normalizeSymbol(query);

  const scored: Array<{ item: T; score: number; order: number }> = [];
  items.forEach((item, order) => {
    const symbol = symbolOf(item);
    const name = nameOf(item).toLowerCase();
    let score: number | undefined;
    if (symbol === symbolText) score = 0;
    else if (symbol.startsWith(symbolText)) score = 1;
    else if (name.startsWith(text)) score = 2;
    else if (name.split(/[^a-z0-9]+/).some((word) => word.startsWith(text))) score = 3;
    else if (symbol.includes(symbolText)) score = 4;
    else if (name.includes(text)) score = 5;
    if (score !== undefined) scored.push({ item, score, order });
  });
  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  return scored.slice(0, limit).map(({ item }) => item);
}
