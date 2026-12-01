/**
 * Quita de una URL el usuario, la contraseña y la query, de modo que se pueda escribir en un log.
 * Si el texto no es una URL válida devuelve `(url inválida)`.
 */
export function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname === '/' ? '' : url.pathname}`;
  } catch {
    return '(url inválida)';
  }
}

/**
 * Mensaje legible de un error cualquiera, sin la traza. Los errores de red de Node (por ejemplo,
 * `ECONNREFUSED` al probar `::1` y `127.0.0.1`) llegan como `AggregateError` con el mensaje vacío:
 * en ese caso se usa su código.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.message !== '') return error.message;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && code !== '') return code;
  if (error instanceof AggregateError && error.errors.length > 0) {
    return describeError(error.errors[0]);
  }
  return error.name;
}
