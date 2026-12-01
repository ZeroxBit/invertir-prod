/**
 * Quita de una URL el usuario, la contraseña y la query (donde viajan las claves de API), de modo
 * que se pueda escribir en un log. Si el texto no es una URL válida devuelve `(url inválida)`.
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
 * Oculta credenciales en un texto libre (por ejemplo, el mensaje de un error de red o de Prisma):
 * `usuario:clave@` dentro de una URL y los parámetros `apikey`, `api_key`, `token`, `password` y
 * `secret`.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]*:[^\s/@]*@/gi, '$1***@')
    .replace(/\b(api[_-]?key|apikey|token|password|secret)=[^&\s'"]+/gi, '$1=***');
}
