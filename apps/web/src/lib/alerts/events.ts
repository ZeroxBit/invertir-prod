/** Evento de `window` con el que un componente avisa de que cambiaron las alertas (crear, editar, borrar). */
export const ALERTS_CHANGED_EVENT = 'invertir:alertas';

/** Avisa a los demás componentes de la página de que las alertas cambiaron: deben volver a pedirlas. */
export function notifyAlertsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ALERTS_CHANGED_EVENT));
}
