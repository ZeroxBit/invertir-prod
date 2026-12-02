import { assertSameLength, nullSeries, runSegments1 } from './internal';
import type { NumberArray, Series } from './types';

/**
 * On-Balance Volume: acumulado del volumen con signo. Empieza en el volumen de la primera vela
 * (como TA-Lib); después suma el volumen si el cierre sube, lo resta si baja y no cambia si es
 * igual. El nivel absoluto depende de dónde empiece la serie: solo tienen significado las
 * diferencias y la forma de la curva.
 * @throws {RangeError} si los arrays difieren en longitud.
 */
export function obv(close: NumberArray, volume: NumberArray): Series {
  assertSameLength('obv', { close, volume });
  return runSegments1([close, volume], ([c, v]) => {
    const n = c.length;
    const out = nullSeries(n);
    if (n === 0) return out;
    let total = v[0]!;
    out[0] = total;
    for (let i = 1; i < n; i++) {
      if (c[i]! > c[i - 1]!) total += v[i]!;
      else if (c[i]! < c[i - 1]!) total -= v[i]!;
      out[i] = total;
    }
    return out;
  });
}

/**
 * VWAP de sesión: Σ(precio típico · volumen) / Σ(volumen) desde el inicio de la sesión, con
 * precio típico = (H + L + C) / 3. Se reinicia cada vez que cambia la clave de `sessionKeys`
 * (por ejemplo, la fecha de la sesión) y solo tiene sentido en datos intradía.
 *
 * Devuelve `null` mientras el volumen acumulado de la sesión es 0 y en las velas con algún valor
 * no finito (esas velas no se acumulan; la sesión continúa).
 * @throws {RangeError} si los arrays difieren en longitud.
 */
export function vwap(
  high: NumberArray,
  low: NumberArray,
  close: NumberArray,
  volume: NumberArray,
  sessionKeys: readonly (string | number)[],
): Series {
  assertSameLength('vwap', { high, low, close, volume, sessionKeys });
  const n = close.length;
  const out = nullSeries(n);
  let currentKey: string | number | undefined;
  let priceVolume = 0;
  let totalVolume = 0;
  for (let i = 0; i < n; i++) {
    const key = sessionKeys[i];
    if (i === 0 || key !== currentKey) {
      currentKey = key;
      priceVolume = 0;
      totalVolume = 0;
    }
    const h = high[i]!;
    const l = low[i]!;
    const c = close[i]!;
    const v = volume[i]!;
    if (![h, l, c, v].every(Number.isFinite)) continue;
    priceVolume += ((h + l + c) / 3) * v;
    totalVolume += v;
    if (totalVolume > 0) out[i] = priceVolume / totalVolume;
  }
  return out;
}
