import type { Signal, SignalTally } from '@invertir/shared';

import { SCORE_DECIMALS, roundTo } from './numbers';

/** Puntuación a partir de la cual el resumen es "Compra fuerte" (y, en negativo, "Venta fuerte"). */
export const STRONG_THRESHOLD = 0.5;

/** Puntuación a partir de la cual el resumen es "Compra" (y, en negativo, "Venta"). */
export const WEAK_THRESHOLD = 0.1;

/** Señal global de una puntuación: ≥ 0,5 compra fuerte; ≥ 0,1 compra; ≤ −0,5 venta fuerte; ≤ −0,1 venta. */
export function signalFromScore(score: number): Signal {
  if (score >= STRONG_THRESHOLD) return 'strong_buy';
  if (score >= WEAK_THRESHOLD) return 'buy';
  if (score <= -STRONG_THRESHOLD) return 'strong_sell';
  if (score <= -WEAK_THRESHOLD) return 'sell';
  return 'neutral';
}

/**
 * Resumen de un grupo de señales. Las señales `null` ("Sin datos" o indicadores sin señal) no
 * cuentan.
 *
 * - `buy` y `sell` cuentan también la compra y la venta fuertes.
 * - `score` = (compras − ventas) / señales válidas; 0 si no hay ninguna.
 * - La señal sale de la puntuación SIN redondear; solo se redondea el valor que se devuelve.
 */
export function tally(signals: readonly (Signal | null)[]): SignalTally {
  let buy = 0;
  let sell = 0;
  let neutral = 0;
  for (const signal of signals) {
    if (signal === 'buy' || signal === 'strong_buy') buy++;
    else if (signal === 'sell' || signal === 'strong_sell') sell++;
    else if (signal === 'neutral') neutral++;
  }
  const valid = buy + sell + neutral;
  const score = valid === 0 ? 0 : (buy - sell) / valid;
  return {
    signal: signalFromScore(score),
    score: roundTo(score, SCORE_DECIMALS),
    buy,
    sell,
    neutral,
  };
}
