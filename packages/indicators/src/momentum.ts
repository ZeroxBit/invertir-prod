import { emaCore } from './moving-averages';
import { assertPeriod, assertSameLength, nullSeries, runSegments, runSegments1 } from './internal';
import type { NumberArray, Series } from './types';

/** Promedio neutro del Ultimate Oscillator (UO = 50) cuando la ventana no tiene rango (ΣTR = 0). */
const FLAT_AVERAGE = 0.5;

/** Bull/Bear Power de Elder. */
export interface BullBearPower {
  bull: Series;
  bear: Series;
}

/**
 * Commodity Channel Index: (TP − SMA(TP)) / (0,015 · DM), con TP = (H + L + C) / 3 y DM la
 * desviación media absoluta de TP respecto a su SMA en la ventana. Los primeros `period - 1`
 * valores son `null`. Si la ventana es plana (DM = 0), vale 0.
 *
 * Es el único indicador de este paquete con coste O(n·period): la desviación media absoluta
 * respecto a una media que cambia en cada vela no admite una actualización deslizante sencilla.
 * @throws {RangeError} si `period` no es un entero >= 1 o los arrays difieren en longitud.
 */
export function cci(high: NumberArray, low: NumberArray, close: NumberArray, period = 14): Series {
  assertPeriod('period', period);
  assertSameLength('cci', { high, low, close });
  return runSegments1([high, low, close], ([h, l, c]) => {
    const n = c.length;
    const out = nullSeries(n);
    const typical = new Float64Array(n);
    for (let i = 0; i < n; i++) typical[i] = (h[i]! + l[i]! + c[i]!) / 3;

    for (let i = period - 1; i < n; i++) {
      const start = i - period + 1;
      let sum = 0;
      let flat = true;
      for (let j = start; j <= i; j++) {
        sum += typical[j]!;
        if (typical[j] !== typical[start]) flat = false;
      }
      if (flat) {
        out[i] = 0; // ventana plana: sin dispersión (evita dividir entre un resto de redondeo)
        continue;
      }
      const mean = sum / period;
      let deviation = 0;
      for (let j = start; j <= i; j++) deviation += Math.abs(typical[j]! - mean);
      deviation /= period;
      out[i] = deviation > 0 ? (typical[i]! - mean) / (0.015 * deviation) : 0;
    }
    return out;
  });
}

/**
 * Rate of Change, en porcentaje: 100·(V − V[hace `period`]) / V[hace `period`]. Los primeros
 * `period` valores son `null`; también lo es el valor cuyo precio de referencia es 0 (indefinido).
 * @throws {RangeError} si `period` no es un entero >= 1.
 */
export function roc(values: NumberArray, period = 10): Series {
  assertPeriod('period', period);
  return runSegments1([values], ([v]) => {
    const out = nullSeries(v.length);
    for (let i = period; i < v.length; i++) {
      const reference = v[i - period]!;
      if (reference !== 0) out[i] = (100 * (v[i]! - reference)) / reference;
    }
    return out;
  });
}

/**
 * Ultimate Oscillator de Williams (0 a 100). BP = C − mín(L, cierre previo); TR = máx(H, cierre
 * previo) − mín(L, cierre previo); Promedio(p) = ΣBP(p) / ΣTR(p);
 * UO = 100·(4·Prom(corto) + 2·Prom(medio) + Prom(largo)) / 7. Los periodos se ordenan de menor a
 * mayor, de modo que el más corto siempre pesa 4. Los primeros `max(period)` valores son `null`.
 * Si las ventanas no tienen rango (ΣTR = 0), su promedio vale 0,5 (neutro).
 * @throws {RangeError} si algún periodo no es un entero >= 1 o los arrays difieren en longitud.
 */
export function ultimateOscillator(
  high: NumberArray,
  low: NumberArray,
  close: NumberArray,
  period1 = 7,
  period2 = 14,
  period3 = 28,
): Series {
  assertPeriod('period1', period1);
  assertPeriod('period2', period2);
  assertPeriod('period3', period3);
  assertSameLength('ultimateOscillator', { high, low, close });
  const periods = [period1, period2, period3].sort((a, b) => a - b) as [number, number, number];
  const weights = [4, 2, 1] as const;
  const longest = periods[2];

  return runSegments1([high, low, close], ([h, l, c]) => {
    const n = c.length;
    const out = nullSeries(n);
    const buyingPressure = new Float64Array(n);
    const range = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const previousClose = c[i - 1]!;
      const trueLow = Math.min(l[i]!, previousClose);
      buyingPressure[i] = c[i]! - trueLow;
      range[i] = Math.max(h[i]!, previousClose) - trueLow;
    }

    // Sumas deslizantes de BP y TR para cada periodo, más un contador exacto de rangos > 0 que
    // permite detectar ventanas sin rango sin depender del redondeo de las sumas.
    const bpSums = [0, 0, 0];
    const trSums = [0, 0, 0];
    const active = [0, 0, 0];
    for (let i = 1; i < n; i++) {
      for (let p = 0; p < 3; p++) {
        const period = periods[p]!;
        bpSums[p]! += buyingPressure[i]!;
        trSums[p]! += range[i]!;
        if (range[i]! > 0) active[p]!++;
        if (i > period) {
          bpSums[p]! -= buyingPressure[i - period]!;
          trSums[p]! -= range[i - period]!;
          if (range[i - period]! > 0) active[p]!--;
        }
      }
      if (i < longest) continue;
      let weighted = 0;
      for (let p = 0; p < 3; p++) {
        const average =
          active[p]! > 0 ? Math.min(1, Math.max(0, bpSums[p]! / trSums[p]!)) : FLAT_AVERAGE;
        weighted += weights[p]! * average;
      }
      out[i] = (100 * weighted) / 7;
    }
    return out;
  });
}

/**
 * Bull/Bear Power de Elder (Elder Ray): `bull` = H − EMA(`period`) del cierre y `bear` =
 * L − EMA(`period`) del cierre. La EMA arranca con la SMA; los primeros `period - 1` valores son
 * `null`.
 * @throws {RangeError} si `period` no es un entero >= 1 o los arrays difieren en longitud.
 */
export function bullBearPower(
  high: NumberArray,
  low: NumberArray,
  close: NumberArray,
  period = 13,
): BullBearPower {
  assertPeriod('period', period);
  assertSameLength('bullBearPower', { high, low, close });
  return runSegments([high, low, close], ['bull', 'bear'] as const, ([h, l, c]) => {
    const trend = emaCore(c, period);
    const bull = nullSeries(c.length);
    const bear = nullSeries(c.length);
    for (let i = 0; i < c.length; i++) {
      const e = trend[i];
      if (e == null) continue;
      bull[i] = h[i]! - e;
      bear[i] = l[i]! - e;
    }
    return { bull, bear };
  });
}
