/**
 * Cursores opacos de paginación: un objeto JSON pequeño en base64url. El cliente solo los devuelve
 * tal cual; si los manipula, `decodeCursor` los rechaza (devuelve `null`).
 */

/** Longitud máxima de un cursor admitido (más allá es basura: los reales miden menos de 60). */
export const MAX_CURSOR_LENGTH = 200;

/** Codifica un cursor. */
export function encodeCursor(payload: object): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/**
 * Decodifica un cursor y lo valida con `guard`. Devuelve `null` si no es base64url, no es JSON o no
 * pasa la comprobación.
 */
export function decodeCursor<T>(cursor: string, guard: (value: unknown) => value is T): T | null {
  if (cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    return guard(value) ? value : null;
  } catch {
    return null;
  }
}
