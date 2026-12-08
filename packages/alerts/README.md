# @invertir/alerts

Lógica pura de las alertas de Invertir Pro (Fase 5): el valor observado de una condición y la máquina de estados (armada, en espera, disparada). Sin E/S ni reloj propio. La usan el worker (evalúa con cada cotización nueva) y la API (`POST /alerts/preview` y crear o reactivar una alerta), de modo que ambos dan siempre el mismo resultado.

Depende de `@invertir/shared` (contratos de las alertas y `TECHNICAL_MAX_CANDLES`) y de `@invertir/indicators` (RSI y media simple).

```ts
import { closesNeeded, evaluateAlert, initialArming, observeAlert } from '@invertir/alerts';

// 1. Cuántos cierres diarios guardados hay que leer (0 en precio y cambio %)
const limit = closesNeeded(condition);

// 2. Qué se ve ahora
const observation = observeAlert(condition, { price, changePercent, sessionDate, closes });
// { value, reference, met } o null si no hay datos suficientes

// 3a. Al crear o reactivar la alerta
const { armed, armedAfterSession } = initialArming(condition, observation, sessionDate);

// 3b. Con cada cotización nueva (`neverObserved: true` si la alerta aún no se había observado)
const next = evaluateAlert({ condition, armed, armedAfterSession }, observation, sessionDate);
// { armed, armedAfterSession, trigger }
```

## API

| Función                                                                                            | Qué hace                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `closesNeeded(condition)`                                                                          | Cierres diarios que hacen falta: 0 (`price`, `change_percent`), el periodo (`sma`) o `TECHNICAL_MAX_CANDLES` (`rsi`).                                    |
| `withCurrentSession(closes, sessionDate, price)`                                                   | Copia de los cierres con la cotización como vela en curso: sustituye el cierre de la sesión, añade la sesión posterior, o no cambia nada si es anterior. |
| `observeAlert(condition, { price, changePercent, sessionDate, closes })`                           | `{ value, reference, met }` o `null`.                                                                                                                    |
| `initialArming(condition, observation, sessionDate)`                                               | `{ armed, armedAfterSession }` al crear o reactivar.                                                                                                     |
| `evaluateAlert({ condition, armed, armedAfterSession, neverObserved? }, observation, sessionDate)` | `{ armed, armedAfterSession, trigger }`.                                                                                                                 |

## Qué se observa

| Condición        | `value`                                                                | `reference`     | Se cumple                                        |
| ---------------- | ---------------------------------------------------------------------- | --------------- | ------------------------------------------------ |
| `price`          | el precio                                                              | `null`          | `>=` (por encima) o `<=` (por debajo) del umbral |
| `change_percent` | el cambio del día, en puntos (3,2 es 3,2 %, igual que el umbral `"3"`) | `null`          | `>=` o `<=` del umbral (con signo)               |
| `rsi`            | RSI(14) diario                                                         | `null`          | `>=` o `<=` del nivel                            |
| `sma`            | el precio                                                              | la media simple | `>` o `<` estrictos respecto a la media          |

- `observeAlert` aplica `withCurrentSession` por dentro (por eso recibe `sessionDate`): los `closes` son los guardados y da igual si ya traen la vela de hoy.
- El RSI se calcula sobre los últimos `TECHNICAL_MAX_CANDLES` cierres (300) más la cotización, igual que en la página de análisis técnico, porque el suavizado de Wilder depende de dónde empieza la serie.
- Devuelve `null` si faltan cierres (el RSI necesita 15; la media, tantos como su periodo) o si el precio, el cambio % o el umbral no son números finitos. No se inventa un valor.

## Máquina de estados

`armed: false` significa "en espera": la condición ya se cumplía al crearla o reactivarla y hay que esperar a que deje de cumplirse.

| Estado                            | Observación     | Resultado                                                                                                     |
| --------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------- |
| cualquiera                        | sin observación | sin cambios                                                                                                   |
| nunca observada (`neverObserved`) | se cumple o no  | primera observación: `initialArming` (armada si no se cumple, en espera si ya se cumple) y nunca `trigger`    |
| armada                            | se cumple       | `trigger` (el estado de armado no cambia: el worker pasa la alerta a `triggered` y deja de evaluarla)         |
| armada                            | no se cumple    | sin cambios                                                                                                   |
| en espera                         | no se cumple    | se arma (`armedAfterSession` pasa a `null`)                                                                   |
| en espera                         | se cumple       | sin cambios, salvo `change_percent` con `sessionDate > armedAfterSession`: se arma y se dispara (otra sesión) |

`initialArming`: sin observación o si no se cumple, armada; si ya se cumple, en espera y, solo en `change_percent`, `armedAfterSession = sessionDate`.

Una alerta creada o reactivada sin datos (o sin cierres suficientes para su RSI o media) queda armada y sin observar: el worker la evalúa con `neverObserved: true` (`lastEvaluatedAt === null`). Su primera observación se trata como si fuera la de la creación: si la condición ya se cumple queda en espera en lugar de dispararse. Desde la segunda observación, las reglas de la tabla.

`evaluateAlert` es una función pura: no evita por sí sola un doble disparo. Que una alerta se dispare una sola vez depende de que quien la use la pase a `triggered` de forma atómica y no vuelva a evaluarla.
