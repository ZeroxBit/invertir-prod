/** Dirección de una variación: sube, baja o sin cambios. */
export type Trend = 'up' | 'down' | 'flat';

/** Dirección de un valor con signo (un cambio o un cambio %). `null` o no numérico es `flat`. */
export function getTrend(value: number | null | undefined): Trend {
  if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) return 'flat';
  return value > 0 ? 'up' : 'down';
}

/** Clase de Tailwind con el color de texto de cada dirección (verde, rojo y gris). */
export const TREND_TEXT_CLASS: Readonly<Record<Trend, string>> = {
  up: 'text-positive',
  down: 'text-negative',
  flat: 'text-muted-foreground',
};

/** Texto para lectores de pantalla de cada dirección. */
export const TREND_LABEL: Readonly<Record<Trend, string>> = {
  up: 'Sube',
  down: 'Baja',
  flat: 'Sin cambios',
};
