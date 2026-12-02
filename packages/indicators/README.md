# @invertir/indicators

Indicadores técnicos en TypeScript puro, sin dependencias en tiempo de ejecución. Los consumen la API (NestJS, CommonJS) y la web (Next.js).

```ts
import { fromCandles, rsi, macd, bollinger, pivotPoints } from '@invertir/indicators';

const { high, low, close, volume } = fromCandles(candles); // velas en orden cronológico ascendente
const rsi14 = rsi(close); // (number | null)[], misma longitud que `close`
const { macd: line, signal, histogram } = macd(close);
const { upper, middle, lower } = bollinger(close);
const levels = pivotPoints(previousDayCandle, 'classic'); // { s3, s2, s1, pivot, r1, r2, r3 }
```

## Forma de la salida (alineada vela a vela)

- La entrada son arrays de números (`readonly number[]`), uno por vela, en orden cronológico ascendente. Nunca se modifican.
- La salida de cada serie tiene **exactamente la misma longitud** que la entrada: `(number | null)[]`. El índice `i` de la salida corresponde a la vela `i`, de modo que se superpone al gráfico sin recalcular índices.
- Mientras un indicador no tiene datos suficientes (periodo de arranque) la salida es `null`. Los `null` solo aparecen al principio, salvo donde la entrada no es válida (ver "Entradas no válidas") o un cociente es indefinido (ROC con referencia 0, VWAP sin volumen).
- Los indicadores con varias líneas devuelven un objeto de series de la misma longitud (`{ macd, signal, histogram }`).
- Array vacío en la entrada → series vacías. Entrada más corta que el periodo → todo `null`.
- `fromCandles(candles)` convierte `{ open, high, low, close, volume }[]` en `{ open, high, low, close, volume }` de arrays.

## Indicadores

| Función                                                      | Salida                                  | Parámetros por defecto | Primer valor (índice)                                            |
| ------------------------------------------------------------ | --------------------------------------- | ---------------------- | ---------------------------------------------------------------- |
| `sma(values, period)`                                        | serie                                   | (obligatorio)          | `period - 1`                                                     |
| `ema(values, period)`                                        | serie                                   | (obligatorio)          | `period - 1`                                                     |
| `wma(values, period)`                                        | serie                                   | (obligatorio)          | `period - 1`                                                     |
| `bollinger(values, period, mult)`                            | `{ middle, upper, lower }`              | 20, 2                  | `period - 1`                                                     |
| `vwap(high, low, close, volume, sessionKeys)`                | serie                                   | -                      | 0 (si hay volumen)                                               |
| `parabolicSar(high, low, step, max)`                         | serie                                   | 0,02 y 0,2             | 1                                                                |
| `rsi(values, period)`                                        | serie (0 a 100)                         | 14                     | `period`                                                         |
| `macd(values, fast, slow, signal)`                           | `{ macd, signal, histogram }`           | 12, 26, 9              | línea: `max(fast, slow) - 1`; señal e histograma: `+ signal - 1` |
| `stochastic(high, low, close, kPeriod, kSmooth, dSmooth)`    | `{ k, d }` (lento, 0 a 100)             | 14, 3, 3               | k: `kPeriod + kSmooth - 2`; d: `+ dSmooth - 1`                   |
| `stochRsi(values, rsiPeriod, stochPeriod, kSmooth, dSmooth)` | `{ k, d }` (0 a 100)                    | 14, 14, 3, 3           | k: 29; d: 31                                                     |
| `atr(high, low, close, period)`                              | serie                                   | 14                     | `period`                                                         |
| `adx(high, low, close, period)`                              | `{ adx, plusDi, minusDi }`              | 14                     | DI: `period`; ADX: `2 * period - 1`                              |
| `cci(high, low, close, period)`                              | serie                                   | 14                     | `period - 1`                                                     |
| `williamsR(high, low, close, period)`                        | serie (-100 a 0)                        | 14                     | `period - 1`                                                     |
| `roc(values, period)`                                        | serie (porcentaje)                      | 10                     | `period`                                                         |
| `obv(close, volume)`                                         | serie                                   | -                      | 0                                                                |
| `ultimateOscillator(high, low, close, p1, p2, p3)`           | serie (0 a 100)                         | 7, 14, 28              | `max(p1, p2, p3)`                                                |
| `bullBearPower(high, low, close, period)`                    | `{ bull, bear }`                        | 13                     | `period - 1`                                                     |
| `pivotPoints(prev, method)`                                  | `{ s3?, s2?, s1, pivot, r1, r2?, r3? }` | -                      | (un solo cálculo, no es una serie)                               |

`method` de los pivotes: `'classic' | 'fibonacci' | 'camarilla' | 'woodie' | 'demark'` (constante `PIVOT_METHODS`). DeMark solo devuelve `s1`, `pivot` y `r1`.

### Puntos pivote

Se calculan a partir de H, L, C y O de la vela ANTERIOR (día, semana o mes previo, según la temporalidad):

- **Clásico**: P = (H+L+C)/3; R1 = 2P−L; S1 = 2P−H; R2 = P+(H−L); S2 = P−(H−L); R3 = H+2(P−L); S3 = L−2(H−P).
- **Fibonacci**: P = (H+L+C)/3; R1/S1 = P ± 0,382(H−L); R2/S2 = P ± 0,618(H−L); R3/S3 = P ± 1,000(H−L).
- **Camarilla**: P = (H+L+C)/3; R1/S1 = C ± (H−L)·1,1/12; R2/S2 = C ± (H−L)·1,1/6; R3/S3 = C ± (H−L)·1,1/4.
- **Woodie**: P = (H+L+2C)/4; R1, S1, R2, S2, R3 y S3 como en el clásico.
- **DeMark**: X = H+2L+C si C<O; 2H+L+C si C>O; H+L+2C si C=O. P = X/4; R1 = X/2−L; S1 = X/2−H.

### VWAP

`vwap` es el VWAP de sesión: Σ(precio típico · volumen) / Σ(volumen) con precio típico (H+L+C)/3. Se reinicia cuando cambia la clave de `sessionKeys` (por ejemplo, la fecha de la sesión; cualquier `string | number`) y solo tiene sentido con datos intradía. Con volumen acumulado 0 devuelve `null`.

## Convenciones y comparación con Twelve Data

Referencia: respuestas reales de Twelve Data para AAPL diario (500 sesiones, 2024-11-29 a 2026-11-27) en `test/fixtures/twelvedata/`. Donde existe una diferencia de convención, el paquete sigue la de Twelve Data. Con las convenciones de abajo (las de TA-Lib, salvo detalles de arranque que no afectan al régimen estable) todos los indicadores coinciden con Twelve Data hasta el redondeo de sus datos; no hizo falta desviarse de ella en ningún caso medible.

| Tema                                                         | Convención adoptada                                                                                                                                                                                | Coincide con Twelve Data                                                                                                                                                               |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desviación típica de Bollinger                               | **Poblacional** (divide entre N), no muestral                                                                                                                                                      | Sí (con la muestral las bandas serían un 2,6 % más anchas)                                                                                                                             |
| Arranque de la EMA (y de la señal del MACD, Bull/Bear Power) | Semilla = SMA de los primeros `period` valores; factor 2/(period+1)                                                                                                                                | Sí. Las dos formas habituales de arrancar convergen, así que con las fixtures no se distinguen más allá de las primeras ~100 sesiones; se adopta la de TA-Lib                          |
| MACD                                                         | EMA(fast) − EMA(slow); señal = EMA(signal) de la línea; histograma = línea − señal. Cada EMA arranca con su propia SMA. La línea aparece antes que la señal                                        | Sí                                                                                                                                                                                     |
| RSI, ATR                                                     | Suavizado de Wilder (factor 1/period); la primera media es la media simple de los primeros `period` valores                                                                                        | Sí                                                                                                                                                                                     |
| ADX, +DI, −DI                                                | Wilder: +DM, −DM y TR suavizados como `s − s/period + x` (la primera suma es la de `period` valores); DX = 100·\|+DI − −DI\| / (+DI + −DI); ADX = media de los primeros `period` DX y luego Wilder | Sí                                                                                                                                                                                     |
| Estocástico                                                  | LENTO: %K rápido → SMA(kSmooth) = %K; %D = SMA(dSmooth) de %K. Escala 0 a 100                                                                                                                      | Sí (`slow_kma_type` y `slow_dma_type` = SMA)                                                                                                                                           |
| StochRSI                                                     | Estocástico del RSI(14) sobre 14 valores, K = SMA(3) del bruto, D = SMA(3) de K. Escala 0 a 100 (no 0 a 1)                                                                                         | Sí                                                                                                                                                                                     |
| CCI                                                          | (TP − SMA(TP)) / (0,015 · desviación media absoluta de TP respecto a su SMA en la ventana), TP = (H+L+C)/3                                                                                         | Sí                                                                                                                                                                                     |
| Williams %R                                                  | −100·(máx(H) − C) / (máx(H) − mín(L)); escala −100 a 0                                                                                                                                             | Sí                                                                                                                                                                                     |
| ROC                                                          | Porcentaje: 100·(V − V[n]) / V[n]                                                                                                                                                                  | Sí                                                                                                                                                                                     |
| Ultimate Oscillator                                          | BP = C − mín(L, Cprev), TR = máx(H, Cprev) − mín(L, Cprev); promedios de 3 ventanas con pesos 4, 2, 1 sobre 7. Los periodos se ordenan: el más corto pesa 4                                        | Sí                                                                                                                                                                                     |
| Parabolic SAR                                                | Algoritmo de TA-Lib (`SAR`): primer valor en la 2.ª vela, dirección inicial por −DM, el SAR se limita al rango de las dos últimas velas, cambio de tendencia: SAR = extremo previo                 | Sí (coincide también en el arranque desde la sesión ~13)                                                                                                                               |
| OBV                                                          | Empieza en el volumen de la primera vela (TA-Lib); +volumen si el cierre sube, −volumen si baja                                                                                                    | Las diferencias coinciden exactamente. El **nivel** depende del origen de la serie: Twelve Data acumula desde antes, y en estas fixtures su nivel es el nuestro + 12 487 800 constante |
| Bull/Bear Power                                              | H − EMA(13) del cierre y L − EMA(13) del cierre (Elder Ray)                                                                                                                                        | No hay fixture (Twelve Data no lo ofrece); se verifica contra una EMA13 calculada en el test                                                                                           |
| VWAP                                                         | Precio típico (H+L+C)/3, acumulado por sesión                                                                                                                                                      | No hay fixture                                                                                                                                                                         |

Los datos de Twelve Data llevan ruido de redondeo de ~1e-5 (cadenas con artefactos de coma flotante simple, como `"358.54001"`); por eso los errores observados no bajan de ese orden.

### Tolerancias y error máximo observado

Los indicadores recursivos (EMA, Wilder, MACD, ADX, StochRSI, SAR) dependen de dónde empiece la serie: Twelve Data calcula sobre un histórico más largo, así que sus primeros valores no coinciden con los nuestros y se comparan las **últimas 250 sesiones** (el error cae por debajo de la tolerancia entre la sesión ~70 y la ~160 según el indicador). Los de ventana (SMA, WMA, Bollinger, Estocástico, CCI, %R, ROC, Ultimate Oscillator) no tienen arranque y se comparan desde su primer valor. Tolerancia absoluta de los tests y error absoluto máximo en las últimas 250 sesiones:

| Indicador                             | Tolerancia          | Error máx. (últ. 250)             | Comparado desde  |
| ------------------------------------- | ------------------- | --------------------------------- | ---------------- |
| SMA(20)                               | 5e-5                | 3,4e-6                            | primer valor     |
| EMA(20)                               | 5e-5                | 6,3e-6                            | últimas 250      |
| WMA(20)                               | 5e-5                | 6,4e-6                            | primer valor     |
| RSI(14)                               | 5e-4                | 2,2e-5                            | últimas 250      |
| MACD línea / señal / histograma       | 5e-5                | 5,7e-6 / 5,4e-6 / 5,2e-6          | últimas 250      |
| Bollinger superior / media / inferior | 1e-4 / 5e-5 / 1e-4  | 7,6e-6 / 3,4e-6 / 8,5e-6          | primer valor     |
| Estocástico %K / %D                   | 5e-4                | 4,7e-5 / 3,5e-5                   | primer valor     |
| StochRSI K / D                        | 2e-3                | 1,2e-4 / 8,9e-5                   | últimas 250      |
| ATR(14)                               | 5e-5                | 6,5e-6                            | últimas 250      |
| ADX / +DI / −DI                       | 5e-4                | 2,9e-5 / 2,5e-5 / 1,6e-5          | últimas 250      |
| CCI(14)                               | 2e-3                | 1,8e-4                            | primer valor     |
| Williams %R(14)                       | 5e-4                | 5,5e-5                            | primer valor     |
| ROC(10)                               | 1e-4                | 7,4e-6                            | primer valor     |
| Ultimate Oscillator(7,14,28)          | 5e-4                | 6,4e-5                            | primer valor     |
| SAR(0,02; 0,2)                        | 1e-4                | 9,1e-6                            | últimas 250      |
| OBV                                   | diferencias exactas | 0 (diferencias diarias idénticas) | las 500 sesiones |

Las tolerancias son de 5 a 20 veces el error observado: dejan margen al redondeo, pero una convención distinta (desviación muestral, otro arranque, otro suavizado) produce diferencias de 1e-2 o más y haría fallar los tests.

## Casos límite y entradas no válidas

- **Periodos**: deben ser enteros >= 1; si no, `RangeError` (`period debe ser un entero >= 1 (recibido: 0)`). `mult` de Bollinger debe ser finito y >= 0; en el SAR, `step` > 0 y `max` >= `step`.
- **Arrays de distinta longitud** en funciones de varias entradas (`high`/`low`/`close`/`volume`/`sessionKeys`) → `RangeError`.
- **Entradas no válidas (`NaN`, `±Infinity`, `null`/`undefined` en tiempo de ejecución)**: nunca propagan basura. La posición no válida (en CUALQUIERA de las entradas) da `null` y corta la serie en tramos independientes: el indicador se recalcula, con su periodo de arranque, en cada tramo, de modo que un hueco no contamina los valores posteriores. Ejemplo: `sma([1, 2, 3, NaN, 5, 6, 7], 2)` → `[null, 1.5, 2.5, null, null, 5.5, 6.5]`. En VWAP la vela no válida da `null` y no se acumula, pero la sesión continúa. `pivotPoints` lanza `RangeError` si H, L, C (u O en DeMark) no son finitos, porque no hay serie con la que alinear un hueco.
- **Serie constante** (sin rango): RSI = 50; Estocástico y StochRSI = 50; Williams %R = −50; Ultimate Oscillator = 50; CCI, ROC, ATR, ADX, +DI, −DI y MACD = 0; Bollinger colapsa en la media. Ningún divisor 0 produce `NaN` ni `Infinity`. **Decisión propia, no verificada con Twelve Data**: las fixtures no tienen ventanas planas y no se pudo consultar a Twelve Data; TA-Lib devuelve 0 en estos cocientes (incluido el RSI), pero un 0 se leería como "sobreventa" o "sobrecompra" en una acción sin movimiento, así que se eligió el valor neutro. Cada valor es una constante del código fuente (`RSI_FLAT`, `STOCHASTIC_FLAT`, `WILLIAMS_R_FLAT`, `FLAT_AVERAGE`) si se quiere cambiar.
- **Serie monótona creciente**: RSI = 100 (decreciente: 0). Si el cierre coincide con el máximo de la ventana, %K = 100 y %R = 0.
- **ROC** con precio de referencia 0 → `null` (indefinido). **VWAP** con volumen acumulado 0 → `null`.
- **MACD**: la línea se muestra desde `max(fast, slow) - 1`; la señal y el histograma, `signal - 1` posiciones después. (TA-Lib solo devolvería valores cuando existe la señal.)
- **SAR**: la dirección inicial se deduce de las dos primeras velas; converge tras el primer cambio de tendencia.

## Rendimiento

Todos los indicadores son O(n) salvo `cci`, que es O(n·period): la desviación media absoluta respecto a una media que cambia en cada vela no admite una actualización deslizante sencilla (con periodo 14 es irrelevante). Las sumas, el WMA y Bollinger usan actualizaciones deslizantes; los máximos y mínimos móviles (estocástico, %R), una cola monótona. Con 5000 velas, todos los indicadores juntos tardaron ~12 ms la primera vez (sin calentar) y ~1,5 ms en caliente; 50 000 velas, ~19 ms. Un test de humo lo comprueba con un margen amplio (250 ms) y vigila que el coste crezca de forma lineal.

## Desarrollo

```bash
pnpm --filter @invertir/indicators build      # tsc -> dist (CommonJS + .d.ts)
pnpm --filter @invertir/indicators test       # Vitest: fixtures reales, casos a mano, propiedades
pnpm --filter @invertir/indicators lint
pnpm --filter @invertir/indicators typecheck
```

Estructura de `src/`: un archivo por familia (`moving-averages`, `bollinger`, `rsi`, `macd`, `stochastic`, `directional`, `momentum`, `volume`, `parabolic-sar`, `pivots`, `candles`), más `internal.ts` (validación, tratamiento de entradas no válidas, ventanas móviles) y `types.ts`. Solo lo exportado en `src/index.ts` es API pública.
