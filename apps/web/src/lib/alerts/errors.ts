import { isApiError } from '@/lib/api';

/**
 * Texto en español de un fallo de la API de alertas. Los 400 y 409 traen su propio mensaje listo
 * para mostrar (`message` del cuerpo); los fallos de red y los 5xx se explican con un texto genérico.
 */
export function describeAlertError(
  error: unknown,
  fallback = 'No se pudo completar la acción. Inténtalo de nuevo.',
): string {
  if (isApiError(error)) {
    if (error.kind === 'network') {
      return 'No se pudo conectar con la API. Revisa que esté en marcha e inténtalo de nuevo.';
    }
    if (error.kind === 'timeout') return 'La API tardó demasiado en responder. Inténtalo de nuevo.';
    if (error.kind === 'http' && error.body !== null) return error.message;
  }
  return fallback;
}
