/** Resultado de validar una entrada: el valor limpio o la lista de mensajes de error (en español). */
export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

/** Un resultado correcto. */
export function ok<T>(value: T): ParseResult<T> {
  return { ok: true, value };
}

/** Un resultado fallido. */
export function fail<T = never>(errors: string[]): ParseResult<T> {
  return { ok: false, errors };
}

/** `true` si es un objeto JSON "plano" (ni `null` ni una lista). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
