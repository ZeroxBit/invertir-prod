import { assertFiniteAtLeast, assertSameLength, nullSeries, runSegments1 } from './internal';
import type { NumberArray, Series } from './types';

/** SAR parabólico sobre datos densos. Algoritmo de TA-Lib (`SAR`). O(n). */
function sarCore(high: NumberArray, low: NumberArray, step: number, max: number): Series {
  const n = high.length;
  const out = nullSeries(n);
  if (n < 2) return out;

  // Dirección inicial: corta si la primera vela hace un mínimo menor sin un máximo mayor
  // (−DM > 0, como TA-Lib); en otro caso, larga.
  const downMove = low[0]! - low[1]!;
  const upMove = high[1]! - high[0]!;
  let isLong = !(downMove > 0 && upMove < downMove);

  let af = step;
  let ep: number;
  let sar: number;
  if (isLong) {
    ep = high[1]!;
    sar = low[0]!;
  } else {
    ep = low[1]!;
    sar = high[0]!;
  }

  let newLow = low[1]!;
  let newHigh = high[1]!;
  for (let i = 1; i < n; i++) {
    const prevLow = newLow;
    const prevHigh = newHigh;
    newLow = low[i]!;
    newHigh = high[i]!;

    if (isLong) {
      if (newLow <= sar) {
        // Cambio a corto: el SAR pasa a ser el extremo de la tendencia anterior.
        isLong = false;
        sar = Math.max(ep, prevHigh, newHigh);
        out[i] = sar;
        af = step;
        ep = newLow;
        sar += af * (ep - sar);
        sar = Math.max(sar, prevHigh, newHigh);
      } else {
        out[i] = sar;
        if (newHigh > ep) {
          ep = newHigh;
          af = Math.min(af + step, max);
        }
        sar += af * (ep - sar);
        sar = Math.min(sar, prevLow, newLow);
      }
    } else if (newHigh >= sar) {
      // Cambio a largo.
      isLong = true;
      sar = Math.min(ep, prevLow, newLow);
      out[i] = sar;
      af = step;
      ep = newHigh;
      sar += af * (ep - sar);
      sar = Math.min(sar, prevLow, newLow);
    } else {
      out[i] = sar;
      if (newLow < ep) {
        ep = newLow;
        af = Math.min(af + step, max);
      }
      sar += af * (ep - sar);
      sar = Math.max(sar, prevHigh, newHigh);
    }
  }
  return out;
}

/**
 * SAR parabólico de Wilder (algoritmo de TA-Lib). El primer valor es el de la segunda vela
 * (índice 1); el de la primera es `null`. El factor de aceleración parte de `step`, crece `step`
 * cada vez que se marca un nuevo extremo y se limita a `max`. Al cruzarse el precio con el SAR, la
 * tendencia cambia: el SAR pasa a ser el extremo de la tendencia anterior y el factor se reinicia.
 * Hay una pequeña dependencia del arranque: la dirección inicial se deduce de las dos primeras
 * velas y el SAR converge tras el primer cambio de tendencia.
 * @throws {RangeError} si `step` no es un número finito > 0, `max` < `step` o los arrays difieren.
 */
export function parabolicSar(high: NumberArray, low: NumberArray, step = 0.02, max = 0.2): Series {
  assertFiniteAtLeast('step', step, Number.MIN_VALUE);
  assertFiniteAtLeast('max', max, step);
  assertSameLength('parabolicSar', { high, low });
  return runSegments1([high, low], ([h, l]) => sarCore(h, l, step, max));
}
