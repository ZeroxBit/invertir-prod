import { describe, expect, it } from 'vitest';

import {
  adx,
  atr,
  bollinger,
  bullBearPower,
  cci,
  ema,
  fromCandles,
  macd,
  obv,
  parabolicSar,
  roc,
  rsi,
  sma,
  stochRsi,
  stochastic,
  ultimateOscillator,
  vwap,
  williamsR,
  wma,
} from '../src';
import { expectSeries } from './helpers';

/** Ejemplos calculados a mano, pequeños para poder seguir la aritmética. */

describe('medias móviles (a mano)', () => {
  it('SMA(3) de 1..5', () => {
    expectSeries(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  });

  it('SMA(1) es la propia serie', () => {
    expectSeries(sma([4, 8, 15], 1), [4, 8, 15]);
  });

  it('EMA(3): semilla = SMA de los 3 primeros; k = 0,5', () => {
    // semilla (10+11+12)/3 = 11; luego 11 + 0,5·(11−11) = 11; 11 + 0,5·(13−11) = 12
    expectSeries(ema([10, 11, 12, 11, 13], 3), [null, null, 11, 11, 12]);
  });

  it('WMA(3): pesos 1, 2, 3 (el más reciente pesa más)', () => {
    // (1·1 + 2·2 + 3·3)/6 = 14/6; (1·2 + 2·3 + 3·4)/6 = 20/6
    expectSeries(wma([1, 2, 3, 4], 3), [null, null, 14 / 6, 20 / 6]);
  });
});

describe('Bollinger (a mano)', () => {
  it('usa la desviación típica POBLACIONAL', () => {
    // ventana [1,3]: media 2, desviación poblacional 1 (la muestral sería √2)
    const bands = bollinger([1, 3, 5], 2, 2);
    expectSeries(bands.middle, [null, 2, 4]);
    expectSeries(bands.upper, [null, 4, 6]);
    expectSeries(bands.lower, [null, 0, 2]);
  });

  it('el multiplicador escala el ancho', () => {
    const bands = bollinger([1, 3], 2, 0.5);
    expectSeries(bands.upper, [null, 2.5]);
    expectSeries(bands.lower, [null, 1.5]);
  });
});

describe('RSI (a mano)', () => {
  it('RSI(2) de 1,2,3,2,3 con suavizado de Wilder', () => {
    // idx2: ganancia media 1, pérdida media 0 → 100
    // idx3: cambio −1: ganancia (1·1+0)/2 = 0,5; pérdida (0·1+1)/2 = 0,5 → 50
    // idx4: cambio +1: ganancia (0,5+1)/2 = 0,75; pérdida (0,5+0)/2 = 0,25 → 75
    expectSeries(rsi([1, 2, 3, 2, 3], 2), [null, null, 100, 50, 75]);
  });
});

describe('MACD (a mano)', () => {
  it('con una tendencia lineal la línea es constante y el histograma 0', () => {
    // EMA(2) de 1..6: 1,5; 2,5; 3,5; … y EMA(3): 2; 3; 4; … → MACD = 0,5 desde el índice 2
    // la señal EMA(2) arranca en el índice 3 con la SMA de los dos primeros MACD (0,5)
    const result = macd([1, 2, 3, 4, 5, 6], 2, 3, 2);
    expectSeries(result.macd, [null, null, 0.5, 0.5, 0.5, 0.5]);
    expectSeries(result.signal, [null, null, null, 0.5, 0.5, 0.5]);
    expectSeries(result.histogram, [null, null, null, 0, 0, 0]);
  });
});

describe('osciladores de rango (a mano)', () => {
  const high = [10, 12, 14, 13];
  const low = [8, 9, 11, 10];
  const close = [9, 11, 13, 11.5];

  it('estocástico con periodo 3 y sin suavizado', () => {
    // idx2: máx 14, mín 8 → (13−8)/6·100; idx3: máx 14, mín 9 → (11,5−9)/5·100 = 50
    const result = stochastic(high, low, close, 3, 1, 1);
    expectSeries(result.k, [null, null, 500 / 6, 50]);
    expectSeries(result.d, [null, null, 500 / 6, 50]);
  });

  it('estocástico con suavizado SMA(2) de %K', () => {
    const result = stochastic(high, low, close, 3, 2, 1);
    expectSeries(result.k, [null, null, null, (500 / 6 + 50) / 2]);
  });

  it('Williams %R con periodo 3', () => {
    // idx2: −100·(14−13)/6; idx3: −100·(14−11,5)/5 = −50
    expectSeries(williamsR(high, low, close, 3), [null, null, -100 / 6, -50]);
  });

  it('StochRSI sobre una serie con RSI conocido', () => {
    // RSI(2) de 1,2,3,2,3 = [_, _, 100, 50, 75]; ventana 2:
    // idx3: máx 100, mín 50 → (50−50)/50 = 0; idx4: máx 75, mín 50 → (75−50)/25 = 100
    const result = stochRsi([1, 2, 3, 2, 3], 2, 2, 1, 1);
    expectSeries(result.k, [null, null, null, 0, 100]);
    expectSeries(result.d, [null, null, null, 0, 100]);
  });
});

describe('ROC, OBV, ATR, CCI (a mano)', () => {
  it('ROC en porcentaje', () => {
    expectSeries(roc([100, 110, 121], 1), [null, 10, 10]);
    expectSeries(roc([100, 110, 121], 2), [null, null, 21]);
  });

  it('OBV suma, resta o mantiene según el cierre', () => {
    expectSeries(obv([10, 11, 10, 10, 12], [100, 200, 300, 400, 500]), [100, 300, 0, 0, 500]);
  });

  it('ATR(2) de Wilder', () => {
    // TR1 = máx(3, |12−9|, |9−9|) = 3; TR2 = máx(2, |13−11|, 0) = 2; TR3 = máx(2, 0, |10−12|) = 2
    // ATR[2] = (3+2)/2 = 2,5; ATR[3] = (2,5·1 + 2)/2 = 2,25
    const result = atr([10, 12, 13, 12], [8, 9, 11, 10], [9, 11, 12, 11], 2);
    expectSeries(result, [null, null, 2.5, 2.25]);
  });

  it('CCI(3): (TP − media) / (0,015 · desviación media)', () => {
    // TP = 1, 2, 6 → media 3, DM = (2+1+3)/3 = 2 → (6−3)/(0,015·2) = 100
    expectSeries(cci([1, 2, 6], [1, 2, 6], [1, 2, 6], 3), [null, null, 100]);
  });
});

describe('ADX y Ultimate Oscillator (a mano)', () => {
  it('+DI, −DI y ADX con periodo 2', () => {
    // i=1: +DM 2, −DM 0, TR 3 · i=2: +DM 2, −DM 0, TR 3 · i=3: +DM 1, −DM 0, TR 2
    // i=2: sumas 4, 0, 6 → +DI 66,67 · i=3: +DM 4+1−4/2 = 3; TR 6+2−6/2 = 5 → +DI 60
    // DX = 100 en ambos; ADX[3] = media(100, 100) = 100
    const result = adx([10, 12, 14, 15], [8, 10, 11, 13], [9, 11, 13, 14], 2);
    expectSeries(result.plusDi, [null, null, 200 / 3, 60]);
    expectSeries(result.minusDi, [null, null, 0, 0]);
    expectSeries(result.adx, [null, null, null, 100]);
  });

  it('Ultimate Oscillator(1,2,3)', () => {
    // BP = 2, 2, 1 y TR = 3, 3, 2 (i = 1..3). En i=3:
    // prom1 = 1/2; prom2 = 3/5; prom3 = 5/8 → 100·(4·0,5 + 2·0,6 + 0,625)/7
    const result = ultimateOscillator([10, 12, 13, 14], [8, 9, 10, 12], [9, 11, 12, 13], 1, 2, 3);
    expectSeries(result, [null, null, null, (100 * (2 + 1.2 + 0.625)) / 7]);
  });

  it('ordena los periodos: el más corto siempre pesa 4', () => {
    const args = [
      [10, 12, 13, 14],
      [8, 9, 10, 12],
      [9, 11, 12, 13],
    ] as const;
    expectSeries(ultimateOscillator(...args, 3, 2, 1), ultimateOscillator(...args, 1, 2, 3));
  });
});

describe('SAR parabólico (a mano)', () => {
  it('sigue la tendencia, acelera y se invierte al cruzarse', () => {
    // Alcistas al inicio (sin −DM): SAR inicial = mínimo de la 1.ª vela (8), EP = 11, AF = 0,02.
    // i=1: sale 8; EP no sube; SAR = 8 + 0,02·(11−8) = 8,06
    // i=2: sale 8,06; nuevo EP 12, AF 0,04; SAR = 8,06 + 0,04·(12−8,06) = 8,2176
    // i=3: el mínimo 7 <= 8,2176 → cambio a corto: sale el EP anterior (12); AF 0,02; EP 7;
    //      SAR = 12 + 0,02·(7−12) = 11,9, limitado por el máximo previo 12 → 12
    // i=4: sale 12; nuevo EP 6, AF 0,04; SAR = 12 + 0,04·(6−12) = 11,76
    // i=5: sale 11,76
    const high = [10, 11, 12, 11.5, 11, 10.5];
    const low = [8, 9, 10, 7, 6, 5.5];
    expectSeries(parabolicSar(high, low, 0.02, 0.2), [null, 8, 8.06, 12, 12, 11.76]);
  });

  it('el factor de aceleración no supera el máximo', () => {
    // Tendencia alcista sostenida con nuevos máximos cada vela: AF sube 0,1 hasta el tope 0,2.
    const high = [10, 11, 12, 13, 14, 15];
    const low = [9, 10, 11, 12, 13, 14];
    // SAR0 = 9, EP = 11. i=1: sale 9; EP no sube (11 no es > 11); SAR = 9 + 0,1·2 = 9,2
    // i=2: sale 9,2; EP 12, AF 0,2; SAR = 9,2 + 0,2·(12−9,2) = 9,76
    // i=3: sale 9,76; EP 13, AF 0,3 → tope 0,2; SAR = 9,76 + 0,2·(13−9,76) = 10,408
    // i=4: sale 10,408; EP 14, AF 0,2; SAR = 10,408 + 0,2·(14−10,408) = 11,1264
    // i=5: sale 11,1264
    expectSeries(parabolicSar(high, low, 0.1, 0.2), [null, 9, 9.2, 9.76, 10.408, 11.1264]);
  });
});

describe('VWAP (a mano)', () => {
  const high = [10, 12, 20, 22];
  const low = [8, 10, 18, 20];
  const close = [9, 11, 19, 21];
  const volume = [100, 300, 50, 150];

  it('acumula dentro de la sesión y se reinicia al cambiar la clave', () => {
    // sesión A: PT = 9 y 11 → (9·100 + 11·300)/400 = 10,5
    // sesión B: PT = 19 y 21 → (19·50 + 21·150)/200 = 20,5
    const result = vwap(high, low, close, volume, ['A', 'A', 'B', 'B']);
    expectSeries(result, [9, 10.5, 19, 20.5]);
  });

  it('sin reinicio es un VWAP acumulado de toda la serie', () => {
    const result = vwap(high, low, close, volume, [1, 1, 1, 1]);
    // (9·100 + 11·300 + 19·50 + 21·150)/600 = 8300/600
    expectSeries(result, [9, 10.5, (900 + 3300 + 950) / 450, 8300 / 600]);
  });

  it('acepta claves numéricas y reinicia en cada cambio, también si la clave vuelve', () => {
    const result = vwap(high, low, close, volume, [1, 2, 1, 2]);
    expectSeries(result, [9, 11, 19, 21]);
  });

  it('con volumen cero acumulado no hay VWAP (null, nunca NaN)', () => {
    const result = vwap([10, 12, 20], [8, 10, 18], [9, 11, 19], [0, 0, 50], ['A', 'A', 'A']);
    expectSeries(result, [null, null, 19]);
  });
});

describe('Bull/Bear Power (a mano)', () => {
  it('H − EMA y L − EMA del cierre', () => {
    // EMA(3) de 10,11,12,11,13 = [_, _, 11, 11, 12]
    const result = bullBearPower(
      [11, 12, 13, 12, 14],
      [9, 10, 11, 10, 12],
      [10, 11, 12, 11, 13],
      3,
    );
    expectSeries(result.bull, [null, null, 2, 1, 2]);
    expectSeries(result.bear, [null, null, 0, -1, 0]);
  });
});

describe('fromCandles', () => {
  it('separa las velas en un array por campo, conservando el orden', () => {
    const candles = [
      { open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, time: 'extra' },
      { open: 1.5, high: 3, low: 1, close: 2.5, volume: 20, time: 'extra' },
    ];
    expect(fromCandles(candles)).toEqual({
      open: [1, 1.5],
      high: [2, 3],
      low: [0.5, 1],
      close: [1.5, 2.5],
      volume: [10, 20],
    });
  });

  it('una lista vacía da arrays vacíos', () => {
    expect(fromCandles([])).toEqual({ open: [], high: [], low: [], close: [], volume: [] });
  });
});
