import {
  adx,
  atr,
  bullBearPower,
  cci,
  fromCandles,
  macd,
  roc,
  rsi,
  stochRsi,
  stochastic,
  ultimateOscillator,
  williamsR,
  type Series,
} from '@invertir/indicators';
import type { Candle, OscillatorRow, Signal } from '@invertir/shared';

import { OSCILLATOR_DECIMALS, PRICE_DECIMALS, compare, roundTo } from './numbers';

/** Umbrales de las reglas de los osciladores (ver "Reglas de las señales técnicas" en el plan). */
export const RULES = {
  rsi: { oversold: 30, overbought: 70 },
  stochastic: { oversold: 20, overbought: 80 },
  adx: { trend: 20 },
  williamsR: { oversold: -80, overbought: -20 },
  cci: { oversold: -100, overbought: 100 },
  ultimateOscillator: { buy: 70, sell: 30 },
  /** Sesiones de la media del ATR con la que se compara su último valor. */
  atrAverageSessions: 50,
} as const;

/** Nota del ATR cuando supera su media de 50 sesiones. */
export const HIGH_VOLATILITY = 'Volatilidad alta';
/** Nota del ATR cuando no supera su media de 50 sesiones. */
export const LOW_VOLATILITY = 'Volatilidad baja';

/** Un valor del último índice de una serie, o `null` si no hay (arranque del indicador). */
function valueAt(series: Series, index: number): number | null {
  return series[index] ?? null;
}

interface Row {
  id: string;
  name: string;
  value: number | null;
  signal: Signal | null;
  decimals: number;
  note?: string | undefined;
}

function toRow({ id, name, value, signal, decimals, note }: Row): OscillatorRow {
  const row: OscillatorRow = { id, name, value: roundTo(value, decimals), signal };
  if (note !== undefined) row.note = note;
  return row;
}

/** Señal de una regla con dos condiciones: compra si `buy`, venta si `sell` y neutral si ninguna. */
function decide(buy: boolean, sell: boolean): Signal {
  return buy ? 'buy' : sell ? 'sell' : 'neutral';
}

/**
 * Osciladores e indicadores de tendencia y volatilidad con su señal, según las reglas del plan.
 * "Sube" y "baja" comparan el ÚLTIMO valor con el ANTERIOR (con tolerancia: dos valores iguales no
 * suben ni bajan).
 *
 * | Indicador | Compra | Venta |
 * |---|---|---|
 * | RSI(14) | < 30 y sube | > 70 y baja |
 * | Estocástico(14,3,3) | %K < 20 y %K > %D | %K > 80 y %K < %D |
 * | StochRSI(14,14,3,3) | K < 20 y K > D | K > 80 y K < D |
 * | MACD(12,26,9) | MACD > señal | MACD < señal |
 * | ADX(14) | ADX > 20 y +DI > −DI | ADX > 20 y −DI > +DI |
 * | Williams %R(14) | < −80 y sube | > −20 y baja |
 * | CCI(14) | < −100 y sube | > 100 y baja |
 * | ROC(10) | > 0 y sube | < 0 y baja |
 * | Ultimate Oscillator(7,14,28) | > 70 | < 30 |
 * | Bull/Bear Power(13) | bull + bear > 0 y sube | bull + bear < 0 y baja |
 * | ATR(14) | sin señal | sin señal |
 *
 * Todo lo demás es Neutral. Si falta algún dato que la regla necesita (el valor, el anterior o la
 * otra línea), la fila queda "Sin datos": `value` o `signal` a `null`, y no cuenta en el resumen.
 * Los valores solo se redondean al construir la fila; las señales salen de los valores exactos.
 *
 * @param candles Velas en orden cronológico ascendente.
 * @returns Una fila por indicador; lista vacía si no hay velas.
 */
export function evaluateOscillators(candles: readonly Candle[]): OscillatorRow[] {
  if (candles.length === 0) return [];
  const { high, low, close } = fromCandles(candles);
  const last = candles.length - 1;
  const price = close[last] as number;
  const priceScale = Math.max(1, Math.abs(price));
  const now = (series: Series) => valueAt(series, last);
  const before = (series: Series) => valueAt(series, last - 1);

  // Compara el último valor con el anterior: 1 sube, -1 baja, 0 igual, null si no hay anterior.
  const trend = (series: Series): -1 | 0 | 1 | null => {
    const current = now(series);
    const previous = before(series);
    return current === null || previous === null ? null : compare(current, previous);
  };

  const rows: OscillatorRow[] = [];

  // RSI(14)
  {
    const series = rsi(close, 14);
    const value = now(series);
    const direction = trend(series);
    const signal =
      value === null || direction === null
        ? null
        : decide(
            value < RULES.rsi.oversold && direction > 0,
            value > RULES.rsi.overbought && direction < 0,
          );
    const note =
      value === null
        ? undefined
        : value > RULES.rsi.overbought
          ? 'Sobrecompra'
          : value < RULES.rsi.oversold
            ? 'Sobreventa'
            : undefined;
    rows.push(
      toRow({ id: 'rsi', name: 'RSI(14)', value, signal, decimals: OSCILLATOR_DECIMALS, note }),
    );
  }

  // Estocástico(14,3,3) y StochRSI(14,14,3,3): %K contra %D
  const lines = (id: string, name: string, k: Series, d: Series) => {
    const kValue = now(k);
    const dValue = now(d);
    const signal =
      kValue === null || dValue === null
        ? null
        : decide(
            kValue < RULES.stochastic.oversold && compare(kValue, dValue) > 0,
            kValue > RULES.stochastic.overbought && compare(kValue, dValue) < 0,
          );
    rows.push(toRow({ id, name, value: kValue, signal, decimals: OSCILLATOR_DECIMALS }));
  };
  {
    const { k, d } = stochastic(high, low, close, 14, 3, 3);
    lines('stochastic', 'Estocástico(14,3,3)', k, d);
  }
  {
    const { k, d } = stochRsi(close, 14, 14, 3, 3);
    lines('stoch_rsi', 'StochRSI(14,14,3,3)', k, d);
  }

  // MACD(12,26,9): línea contra señal
  {
    const { macd: line, signal: signalLine } = macd(close, 12, 26, 9);
    const value = now(line);
    const reference = now(signalLine);
    const direction =
      value === null || reference === null ? null : compare(value, reference, priceScale);
    rows.push(
      toRow({
        id: 'macd',
        name: 'MACD(12,26,9)',
        value,
        signal: direction === null ? null : decide(direction > 0, direction < 0),
        decimals: PRICE_DECIMALS,
      }),
    );
  }

  // ADX(14): fuerza de la tendencia y dirección por +DI y −DI
  {
    const { adx: strength, plusDi, minusDi } = adx(high, low, close, 14);
    const value = now(strength);
    const plus = now(plusDi);
    const minus = now(minusDi);
    const signal =
      value === null || plus === null || minus === null
        ? null
        : decide(
            value > RULES.adx.trend && compare(plus, minus) > 0,
            value > RULES.adx.trend && compare(plus, minus) < 0,
          );
    rows.push(toRow({ id: 'adx', name: 'ADX(14)', value, signal, decimals: OSCILLATOR_DECIMALS }));
  }

  // Williams %R(14), CCI(14) y ROC(10): zona extrema y cambio de dirección
  const momentum = (
    id: string,
    name: string,
    series: Series,
    isBuyZone: (value: number) => boolean,
    isSellZone: (value: number) => boolean,
  ) => {
    const value = now(series);
    const direction = trend(series);
    const signal =
      value === null || direction === null
        ? null
        : decide(isBuyZone(value) && direction > 0, isSellZone(value) && direction < 0);
    rows.push(toRow({ id, name, value, signal, decimals: OSCILLATOR_DECIMALS }));
  };
  momentum(
    'williams_r',
    'Williams %R(14)',
    williamsR(high, low, close, 14),
    (value) => value < RULES.williamsR.oversold,
    (value) => value > RULES.williamsR.overbought,
  );
  momentum(
    'cci',
    'CCI(14)',
    cci(high, low, close, 14),
    (value) => value < RULES.cci.oversold,
    (value) => value > RULES.cci.overbought,
  );
  momentum(
    'roc',
    'ROC(10)',
    roc(close, 10),
    (value) => value > 0,
    (value) => value < 0,
  );

  // Ultimate Oscillator(7,14,28): umbrales fijos, sin dirección
  {
    const value = now(ultimateOscillator(high, low, close, 7, 14, 28));
    rows.push(
      toRow({
        id: 'ultimate_oscillator',
        name: 'Ultimate Oscillator(7,14,28)',
        value,
        signal:
          value === null
            ? null
            : decide(value > RULES.ultimateOscillator.buy, value < RULES.ultimateOscillator.sell),
        decimals: OSCILLATOR_DECIMALS,
      }),
    );
  }

  // Bull/Bear Power(13): suma de las dos fuerzas, contra cero y con su dirección
  {
    const { bull, bear } = bullBearPower(high, low, close, 13);
    const sum = (index: number): number | null => {
      const b = valueAt(bull, index);
      const s = valueAt(bear, index);
      return b === null || s === null ? null : b + s;
    };
    const value = sum(last);
    const previous = sum(last - 1);
    const signal =
      value === null || previous === null
        ? null
        : decide(
            compare(value, 0, priceScale) > 0 && compare(value, previous, priceScale) > 0,
            compare(value, 0, priceScale) < 0 && compare(value, previous, priceScale) < 0,
          );
    rows.push(
      toRow({
        id: 'bull_bear_power',
        name: 'Bull/Bear Power(13)',
        value,
        signal,
        decimals: PRICE_DECIMALS,
      }),
    );
  }

  // ATR(14): sin señal; la nota compara con su media de 50 sesiones
  {
    const series = atr(high, low, close, 14);
    const value = now(series);
    const valid = series.filter((entry): entry is number => entry !== null);
    let note: string | undefined;
    if (value !== null && valid.length >= RULES.atrAverageSessions) {
      const recent = valid.slice(-RULES.atrAverageSessions);
      const average = recent.reduce((sum, entry) => sum + entry, 0) / recent.length;
      note = compare(value, average) > 0 ? HIGH_VOLATILITY : LOW_VOLATILITY;
    }
    rows.push(
      toRow({ id: 'atr', name: 'ATR(14)', value, signal: null, decimals: PRICE_DECIMALS, note }),
    );
  }

  return rows;
}
