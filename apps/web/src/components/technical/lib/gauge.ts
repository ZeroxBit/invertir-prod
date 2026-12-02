import type { Signal } from '@invertir/shared';

/** Ángulo máximo de la aguja respecto a la vertical: -90° (venta fuerte) a 90° (compra fuerte). */
export const NEEDLE_MAX_ANGLE = 90;

/**
 * Ángulo de la aguja, en grados desde la vertical (0° es "neutral" y apunta arriba), para una
 * puntuación de -1 a 1. La relación es lineal: 1 de puntuación son 90°. Una puntuación fuera de
 * rango se recorta y una no numérica se trata como 0.
 */
export function needleAngle(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.max(-1, Math.min(1, score)) * NEEDLE_MAX_ANGLE;
}

/** Zona del velocímetro: una señal y el tramo de puntuación (y de ángulo) que ocupa. */
export interface GaugeZone {
  signal: Signal;
  /** Puntuación desde la que empieza la zona. */
  from: number;
  /** Puntuación en la que termina la zona. */
  to: number;
}

/**
 * Las 5 zonas, de izquierda a derecha. Los límites son los de las reglas del resumen (±0.1 y ±0.5
 * de puntuación), así la aguja siempre cae en la zona de la señal que se muestra: la zona neutral
 * es estrecha (18°) y las "fuertes" ocupan 45° cada una.
 */
export const GAUGE_ZONES: readonly GaugeZone[] = [
  { signal: 'strong_sell', from: -1, to: -0.5 },
  { signal: 'sell', from: -0.5, to: -0.1 },
  { signal: 'neutral', from: -0.1, to: 0.1 },
  { signal: 'buy', from: 0.1, to: 0.5 },
  { signal: 'strong_buy', from: 0.5, to: 1 },
];

/** Opacidad de cada zona: las "fuertes" van a plena intensidad, las normales más suaves. */
export const ZONE_OPACITY: Readonly<Record<Signal, number>> = {
  strong_sell: 1,
  sell: 0.55,
  neutral: 0.4,
  buy: 0.55,
  strong_buy: 1,
};

/** Punto de una circunferencia: `degrees` se mide desde la vertical (positivo, a la derecha). */
export function polarPoint(cx: number, cy: number, radius: number, degrees: number) {
  const radians = (degrees * Math.PI) / 180;
  return {
    x: Math.round((cx + radius * Math.sin(radians)) * 100) / 100,
    y: Math.round((cy - radius * Math.cos(radians)) * 100) / 100,
  };
}

/** Trazo SVG de un arco entre dos ángulos (en grados desde la vertical) de un semicírculo. */
export function arcPath(cx: number, cy: number, radius: number, from: number, to: number): string {
  const start = polarPoint(cx, cy, radius, from);
  const end = polarPoint(cx, cy, radius, to);
  const largeArc = to - from > 180 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y}`;
}
