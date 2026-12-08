/**
 * Valida una nota: texto recortado de hasta `maxLength` caracteres; vacío es `null` y ausente es
 * `undefined`. Si no es válida añade el error y devuelve `undefined`.
 */
export function readNote(
  value: unknown,
  maxLength: number,
  errors: string[],
): string | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    errors.push('note debe ser un texto');
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    errors.push(`note admite como máximo ${maxLength} caracteres`);
    return undefined;
  }
  return trimmed === '' ? null : trimmed;
}
