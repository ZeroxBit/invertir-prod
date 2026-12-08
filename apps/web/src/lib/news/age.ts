/** Minutos sin descargas a partir de los cuales se avisa de que las noticias no se actualizan. */
export const STALE_AFTER_MINUTES = 30;

/**
 * Cuánto hace de un instante, en palabras: `hace menos de 1 min`, `hace 12 min`, `hace 3 h`,
 * `hace 2 días`. Un instante en el futuro (reloj descuadrado) cuenta como ahora.
 */
export function describeAge(minutes: number): string {
  const whole = Math.max(0, Math.floor(minutes));
  if (whole < 1) return 'hace menos de 1 min';
  if (whole < 60) return `hace ${whole} min`;
  const hours = Math.floor(whole / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'hace 1 día' : `hace ${days} días`;
}

/** Minutos entre un instante ISO y `now`, o `null` si el instante no es válido. */
export function minutesSince(iso: string, now: number): number | null {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? null : (now - time) / 60_000;
}
