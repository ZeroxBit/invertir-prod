/**
 * La URL de una noticia si es un enlace web (`http:` o `https:`), o `null` si no lo es. Una URL con
 * otro esquema (`javascript:`, `data:`, `file:`…) o que no se puede leer no debe llegar nunca a un
 * `href`: la noticia se muestra como texto.
 */
export function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
