# @invertir/portfolio

Cálculo puro del portafolio de Invertir Pro (Fase 5): posiciones, ganancias, distribución, serie histórica y validación de operaciones. Sin E/S ni reloj propio: todo lo que necesita (operaciones, cotizaciones, tipos de cambio, cierres, fechas) entra por parámetros. Lo consumen la API y el worker (NestJS, CommonJS).

Depende de `@invertir/shared` (contratos) y de `decimal.js`. Todo el dinero y las cantidades se calculan en `Decimal` (un constructor propio con 40 cifras; la configuración global de `decimal.js` no se toca) y solo se pasan a `number` al devolver el resultado.

```ts
import {
  computeHistory,
  computePortfolio,
  createFxTable,
  openQuantities,
  validateLedger,
} from '@invertir/portfolio';

const fx = createFxTable({
  daily: { 'EUR/USD': [{ date: '2026-12-04', close: 1.0842 }] }, // cierres ascendentes
  current: { 'EUR/USD': { rate: 1.09, at: '2026-12-07T20:00:00.000Z', source: 'quote' } },
});

const check = validateLedger(transactions); // { ok: true } o el primer problema
const portfolio = computePortfolio({ transactions, instruments, quotes, fx, currency: 'USD' });
const points = computeHistory({
  transactions,
  instruments,
  closes,
  fx,
  currency: 'USD',
  from: null,
  to,
});
const open = openQuantities(transactions); // Map<instrumentId, cantidad en texto> (solo las abiertas)
```

## API

| Función                                                                                   | Qué hace                                                                                                                                              |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sortLedger(transactions)`                                                                | Copia ordenada: por fecha y, el mismo día, splits, compras, ventas y dividendos; a igualdad, por `id`.                                                |
| `validateLedger(transactions)`                                                            | `{ ok: true }` o el PRIMER problema en orden cronológico: `insufficient_quantity` o `dividend_without_position`.                                      |
| `openQuantities(transactions)`                                                            | `Map` de `instrumentId` a cantidad (texto) de las posiciones abiertas. No valida.                                                                     |
| `createFxTable({ daily, current })`                                                       | Tabla con `rateAt(pair, date)` (último cierre en esa fecha o antes, máximo 7 días; si no, `null`) y `current(pair)`.                                  |
| `computePortfolio({ transactions, instruments, quotes, fx, currency })`                   | `currency`, `totals`, `positions`, `closedPositions`, `allocation`, `fxRates` y `warnings` (el contrato `PortfolioResponse` de shared, sin el resto). |
| `computeHistory({ transactions, instruments, closes, fx, currency, from, to, current? })` | `PortfolioHistoryPoint[]` ascendente.                                                                                                                 |

Las operaciones (`LedgerTransaction`) llevan los números como texto decimal y la fecha como `YYYY-MM-DD`; `quotes` y `closes` se indican por `instrumentId` (`Map`).

## Reglas

- **Costo promedio**. Compra: el costo suma `cantidad × precio + comisión`. Venta: ingreso = `cantidad × precio − comisión`; realizada = ingreso − costo promedio × cantidad. Dividendo neto = importe − comisión. Split: la cantidad se multiplica por `splitTo / splitFrom` y el costo total no cambia.
- **Orden del mismo día**: splits, compras, ventas y dividendos, sin importar el `id` ni cuál se capturó antes (una venta con `id` menor que la compra que la cubre es válida).
- **Polvo (1e-9)**: si tras una venta quedan menos de 1e-9 unidades, la posición se cierra con cantidad 0 y el costo residual entra en la realizada; una venta que excede lo disponible en menos de 1e-9 se acepta como venta total. Un split como 3 a 2 deja cantidades con periodos infinitos (`6.6666666667` en pantalla, redondeada a 10 decimales), y esto permite venderlas.
- **Cerrar y reabrir**: el costo promedio empieza de cero; la realizada y los dividendos se acumulan. `closedPositions` solo lleva las que hoy están en 0.
- **Divisas**: el costo se lleva en paralelo en la divisa del instrumento y en la base, cada operación convertida con el tipo de cambio de su fecha, de modo que la ganancia en la base incluye el efecto del cambio. Conversión: importe / divisor (`GBX`: 100) × USD por unidad principal × (1 o `USD/MXN`). El `fxRate` de una operación sustituye SOLO al tramo divisa a dólares (en un instrumento en USD se ignora); `USD/MXN` sale siempre de la tabla. El valor actual usa el tipo de cambio actual (`fx.current`).
- **Datos que faltan**: nunca se sustituyen por 0; lo que depende de ellos es `null` y se avisa en `warnings`, sin repetidos. Un precio que falta deja `null` el valor y la no realizada, pero no la realizada ni los dividendos. Un tipo de cambio histórico que falta deja `null` lo que depende del costo en la base (lo local sigue calculándose). Un total es `null` si algún sumando lo es. Portafolio vacío: totales en 0 y porcentajes `null`.
- **Identidad** (con todos los datos): `totalGain` = `value` − `netContributed` = `unrealizedGain` + `realizedGain` + `dividends`, con `netContributed` = compras con comisión − ventas netas − dividendos netos. `totalGainPercent` = `totalGain` / total comprado con comisión (también de las posiciones cerradas).
- **Ganancia del día**: describe la SESIÓN de la cotización (`sessionDate`). Son "de la sesión" las operaciones con fecha igual a esa; las de fecha posterior no cuentan en absoluto (ni flujos, ni unidades, ni splits). `dayGain` = (unidades al terminar la sesión) × precio + ventas de la sesión − compras de la sesión − (unidades al empezar, ajustadas por un split de la sesión) × cierre anterior; en la base, todo al tipo de cambio actual. `dayGainPercent` = `dayGain` / (valor al cierre anterior + compras de la sesión). El valor y la no realizada siguen usando las unidades actuales. Una posición cuya única compra es posterior a la sesión tiene `dayGain` 0 y `dayGainPercent` `null`. Una posición cerrada (hoy o después de la sesión) cuenta en el total si tenía unidades u operaciones en la sesión; una cerrada de la que no hay cotización no aporta (sin cotización no se sabe cuál es la sesión).
- **Distribución**: por instrumento (símbolo), tipo ("Acciones", "ETF", "Criptomonedas"), industria (los ETF en "ETF", la cripto en "Criptomonedas", las acciones sin industria en "Sin clasificar") y divisa (`GBX` con `GBP`). De mayor a menor (a igualdad, por clave), solo con las posiciones que tienen valor en la base, así que los pesos suman 1. El `weight` de cada posición usa ese mismo denominador.

## Serie histórica

- Un punto por cada fecha del rango con vela de algún instrumento que se tenga ese día (al final de la jornada), más las fechas con operaciones. Con `from: null` empieza en la primera operación.
- Precio = último cierre en esa fecha o antes, con 10 días naturales como máximo; si falta el de algún instrumento con posición (o un tipo de cambio), `value` es `null` en ese punto. Sin nada en cartera, `value` es 0.
- `netContributed` es acumulado e incluye las operaciones anteriores a `from`; es `null` desde la primera operación a la que le falta un tipo de cambio.
- **Splits**: normalmente las velas vienen ajustadas por split, así que la cantidad de cada fecha se multiplica por los splits POSTERIORES. Algunas fuentes no ajustan, así que para cada split se decide con los datos: `r` = último cierre anterior al split / primer cierre en la fecha del split o después; si `ln(r)` está más cerca de `ln(splitTo / splitFrom)` que de 0, las velas NO están ajustadas y ese split no multiplica. Sin velas a un lado, se suponen ajustadas.
- Si se pasa `current` (`{ date, value, netContributed }`), es el último punto (sustituye al de esa fecha, y a los posteriores si los hubiera).
- Coste O(operaciones + fechas × instrumentos): los punteros solo avanzan, no se recorren las operaciones en cada fecha (30 posiciones × 5000 sesiones, en torno a 0,2 s).

## Errores

Las funciones lanzan `RangeError` si la entrada está mal formada (fecha que no es `YYYY-MM-DD`, número ilegible, operación de un instrumento que no está en `instruments`, cierres desordenados) y `computePortfolio` también si una venta supera lo que se tenía: valida antes con `validateLedger`.
