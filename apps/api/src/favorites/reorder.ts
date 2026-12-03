/**
 * Comprueba que `requested` es una permutación EXACTA de los favoritos actuales: los mismos
 * símbolos, cada uno una vez, en cualquier orden.
 *
 * @returns `null` si es válida, o un mensaje en español que dice qué sobra, qué falta y qué se
 * repite.
 */
export function validateReorder(
  current: readonly string[],
  requested: readonly string[],
): string | null {
  const currentSet = new Set(current);
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const symbol of requested) {
    if (seen.has(symbol)) repeated.add(symbol);
    seen.add(symbol);
  }
  const extra = [...seen].filter((symbol) => !currentSet.has(symbol));
  const missing = current.filter((symbol) => !seen.has(symbol));
  if (repeated.size === 0 && extra.length === 0 && missing.length === 0) return null;

  const problems: string[] = [];
  if (missing.length > 0) problems.push(`Faltan: ${missing.join(', ')}`);
  if (extra.length > 0) problems.push(`No son favoritos: ${extra.join(', ')}`);
  if (repeated.size > 0) problems.push(`Repetidos: ${[...repeated].join(', ')}`);
  return `La lista debe contener exactamente tus favoritos actuales, cada uno una vez. ${problems.join('. ')}`;
}
