# @invertir/fundamentals

Fundamentales de las acciones de EE.UU. para Invertir Pro (Fase 4): cliente de la SEC (EDGAR),
normalización de los estados financieros, cliente de Finnhub y cálculo de ratios. No usa base de
datos ni variables de entorno: quien lo use (el worker y la API) le pasa la configuración.

```ts
import {
  FinnhubClient,
  SecClient,
  computeRatios,
  normalizeFacts,
  parseSubmissions,
} from '@invertir/fundamentals';

const sec = new SecClient({ userAgent: process.env.SEC_USER_AGENT! }); // "Nombre Apellido correo@dominio"
const data = await sec.getCompanyData('XOM'); // ticker -> CIK, y fusiona los CIK predecesores
if (data) {
  const { annual, quarter, unavailable, lastFiledAt } = normalizeFacts(data.facts);
  const { profile, latestFiling } = parseSubmissions(data.submissions) ?? {};
  const ratios = computeRatios({ annual, quarter, price: 112.4 });
}

const finnhub = new FinnhubClient({ apiKey: process.env.FINNHUB_API_KEY! }); // opcional
const next = await finnhub.getNextEarnings('AAPL');
```

## Fuentes

| Fuente                     | Qué da                                                                                        | Límites                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| SEC `companyfacts`         | Estados financieros anuales (10-K) y trimestrales (10-Q), BPA, dividendo por acción, acciones | 5 peticiones/s (el límite de la SEC es 10), `User-Agent` obligatorio |
| SEC `submissions`          | Razón social, SIC, cierre fiscal, estado, web, último 10-K/10-Q                               | igual                                                                |
| SEC `company_tickers.json` | Ticker -> CIK (caché de 24 h)                                                                 | igual                                                                |
| Finnhub (opcional)         | Perfil, métricas, resultados trimestrales, próximos resultados, recomendaciones               | 50 peticiones/min (60 en el plan gratuito)                           |

- **`SecClient({ userAgent, fetch?, now?, sleep?, minIntervalMs?, timeoutMs?, maxRetries? })`**.
  Sin `userAgent` lanza `FundamentalsError('config')` pidiendo `SEC_USER_AGENT` con nombre y correo.
  El `userAgent` contiene un correo personal: se guarda en un campo privado `#` y se redacta en
  cualquier mensaje de error; nunca se escribe en registros. Ante 429 y 5xx reintenta (3 veces) con
  espera: `Retry-After` si lo hay, y si no 1 s, 2 s, 4 s. Un 404 es "sin datos" (`null`), no un
  error. `getTickerMap()`, `getCompanyFacts(cik)`, `getSubmissions(cik)` y `getCompanyData(symbol)`.
- **`FinnhubClient({ apiKey, fetch?, limiter?, now?, baseUrl?, timeoutMs? })`**. La clave va en la
  cabecera `X-Finnhub-Token` (nunca en la URL) y se redacta en los errores.
- Los errores son `FundamentalsError` con `code` (`config`, `rate_limit`, `auth`, `plan`,
  `bad_request`, `network`, `provider`), `retryable` y `status`.
- `RequestLimiter` (reloj y `sleep` inyectables) hace el límite de velocidad: ventana deslizante
  más intervalo mínimo entre peticiones.

### Símbolos

La SEC escribe `BRK-B`; el símbolo canónico de la plataforma es `BRK.B`. `TickerMap` resuelve los
dos (`canonicalSymbol` pasa los guiones a puntos). Los símbolos de Finnhub son los canónicos.

### Empresas con CIK predecesor

Cuando una empresa cambia de registro en la SEC, el historial queda en el CIK anterior. La tabla
curada `PREDECESSOR_CIKS` (hoy `{ XOM: ['0000034088'] }`) indica el CIK anterior de cada símbolo;
`getCompanyData` baja los hechos de todos y `normalizeFacts` los fusiona (acepta un `companyfacts`
o una lista). Si el mismo periodo está en varios, gana el informe con `filed` más reciente.

## Normalización (`normalizeFacts`)

Devuelve `{ currency, annual, quarter, lastFiledAt?, unavailable? }`, con los periodos del más
reciente al más antiguo. Cada fila es un `FinancialStatementRow` de `@invertir/shared` más
`accession` (número de acceso del informe que presenta el periodo, para guardarlo en la BD).

Convenciones: importes en unidades; `costOfRevenue`, `interestExpense`, `capex`, `dividendsPaid` y
`buybacks` son magnitudes positivas (cada dato del informe se toma en valor absoluto; un trimestre
calculado que resulta negativo es una corrección real y conserva el signo); una partida que no
existe es `null`, nunca se inventa. `freeCashFlow` = flujo operativo − capex, solo si hay ambos.

### Mapeo de conceptos

Todas las listas están en [`src/sec/concepts.ts`](src/sec/concepts.ts) (hay que añadir allí un
concepto nuevo y un test con el caso real). Cada partida tiene una lista ordenada de conceptos
`us-gaap` alternativos y **se resuelve por periodo**: para cada periodo se toma el primer concepto
de la lista que tenga valor en ese periodo (NVIDIA cambió de concepto de ingresos y de capex a mitad
de su historia; el T4 del ejercicio 2020 solo existe con el concepto antiguo). Resumen del primer
concepto de cada partida (los demás son alternativas):

| Partida                                                        | Primer concepto                                                                                       | Alternativas destacadas                                                                                           |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `revenue`                                                      | `Revenues`                                                                                            | `RevenueFromContractWithCustomerExcludingAssessedTax`, `SalesRevenueNet`, `RevenuesNetOfInterestExpense` (bancos) |
| `costOfRevenue`                                                | `CostOfRevenue`                                                                                       | `CostOfGoodsAndServicesSold`, `CostOfGoodsSold`                                                                   |
| `grossProfit`, `operatingIncome`, `incomeTax`                  | `GrossProfit`, `OperatingIncomeLoss`, `IncomeTaxExpenseBenefit`                                       |                                                                                                                   |
| `researchAndDevelopment`                                       | `ResearchAndDevelopmentExpense`                                                                       |                                                                                                                   |
| `sellingGeneralAdmin`                                          | `SellingGeneralAndAdministrativeExpense`                                                              | si falta: SUMA de `SellingAndMarketingExpense` + `GeneralAndAdministrativeExpense` (las que existan)              |
| `interestExpense`                                              | `InterestExpense`                                                                                     | `InterestExpenseNonoperating`, `InterestExpenseDebt`, `InterestExpenseOperating`                                  |
| `pretaxIncome`                                                 | `IncomeLossFromContinuingOperationsBeforeIncomeTaxes...NoncontrollingInterest`                        |                                                                                                                   |
| `netIncome`                                                    | `NetIncomeLoss` (de la matriz)                                                                        | `ProfitLoss`                                                                                                      |
| `epsBasic`, `epsDiluted`, `sharesDiluted`                      | `EarningsPerShareBasic`, `EarningsPerShareDiluted`, `WeightedAverageNumberOfDilutedSharesOutstanding` |                                                                                                                   |
| `cash`                                                         | `CashAndCashEquivalentsAtCarryingValue`                                                               | `CashAndDueFromBanks` (bancos)                                                                                    |
| `shortTermInvestments`                                         | `MarketableSecuritiesCurrent`                                                                         | `ShortTermInvestments`, `DebtSecuritiesCurrent` (NVIDIA desde 2025)                                               |
| `receivables`, `inventory`                                     | `AccountsReceivableNetCurrent`, `InventoryNet`                                                        | `ReceivablesNetCurrent`                                                                                           |
| `totalCurrentAssets`, `totalCurrentLiabilities`, `totalAssets` | `AssetsCurrent`, `LiabilitiesCurrent`, `Assets`                                                       |                                                                                                                   |
| `ppe`                                                          | `PropertyPlantAndEquipmentNet`                                                                        | `RealEstateInvestmentPropertyNet` (REIT)                                                                          |
| `goodwill`, `accountsPayable`                                  | `Goodwill`, `AccountsPayableCurrent`                                                                  |                                                                                                                   |
| `shortTermDebt`                                                | `DebtCurrent` (agregado)                                                                              | si falta: `LongTermDebtCurrent` + `ShortTermBorrowings` (o `CommercialPaper`...); ver "Deuda"                     |
| `longTermDebt`                                                 | `LongTermDebtNoncurrent`                                                                              | `LongTermDebtAndCapitalLeaseObligations`, `LongTermDebt` (menos el vencimiento corriente), `NotesPayable`         |
| `totalLiabilities`                                             | `Liabilities`                                                                                         | si falta, se calcula (ver abajo)                                                                                  |
| `equity`                                                       | `StockholdersEquity` (de la matriz)                                                                   | total con minoritarios MENOS `MinorityInterest` (AT&T, Rivian)                                                    |
| `sharesOutstanding`                                            | `CommonStockSharesOutstanding`                                                                        | acciones de la portada (ver abajo)                                                                                |
| `operatingCashFlow`, `investingCashFlow`, `financingCashFlow`  | `NetCashProvidedByUsedIn...Activities`                                                                |                                                                                                                   |
| `capex`                                                        | `PaymentsToAcquirePropertyPlantAndEquipment` (+ `PaymentsToAcquireEquipmentOnLease` si existe)        | `PaymentsToAcquireProductiveAssets`, `PaymentsForCapitalImprovements` (REIT)                                      |
| `depreciationAmortization`                                     | `DepreciationDepletionAndAmortization` (agregado)                                                     | si falta: SUMA de depreciación + amortización de intangibles; ver "Partidas repartidas"                           |
| `dividendsPaid`, `buybacks`                                    | `PaymentsOfDividends`, `PaymentsForRepurchaseOfCommonStock`                                           | `PaymentsOfDividendsCommonStock`                                                                                  |
| `dividendPerShare`                                             | `CommonStockDividendsPerShareDeclared`                                                                | `CommonStockDividendsPerShareCashPaid`                                                                            |

`Revenues` va antes que `RevenueFromContractWithCustomer...` porque en Berkshire Hathaway, Realty
Income y Walmart el segundo es solo una parte de los ingresos (en JPMorgan, `Revenues` solo existe
en el año y los trimestres usan `RevenuesNetOfInterestExpense`, con el mismo valor). Un concepto más
amplio no puede ir antes que uno más completo del mismo estado.

### Partidas repartidas en varios conceptos

Algunas empresas no declaran un total sino sus partes, y tomar solo una (o la primera que exista)
deja la partida demasiado baja sin avisar. Estas partidas se resuelven **primero con el agregado y,
si el periodo no lo trae, con la SUMA de sus partes**, sin contar nada dos veces (cada parte toma un
solo concepto). Los tipos `ConceptSum` y `ConceptPart` de [`src/sec/concepts.ts`](src/sec/concepts.ts)
lo describen. La suma se hace **por periodo, ANTES de restar acumulados**: el 10-K y los 10-Q de una
empresa pueden etiquetar las partes con conceptos distintos para lo mismo (AMD).

| Partida                    | Agregado                                                                                                                                             | Partes que se suman                                                                                                                                   | Casos reales                                                                                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `depreciationAmortization` | `DepreciationDepletionAndAmortization`, `DepreciationAndAmortization`, `DepreciationAmortizationAndAccretionNet`, `DepreciationAmortizationAndOther` | (mayor de `OtherDepreciationAndAmortization` y `Depreciation`) + (`AdjustmentForAmortization`, o si no `AmortizationOfIntangibleAssets`; opcional)    | AMD 2025: 750 + 2 254 = 3 004 M (antes: solo `Depreciation`, 521 M; en los 10-Q, `null`). Accenture: 581 + 659 = 1 239 M (antes 581). Microsoft: 34 300 + 4 700 = 39 000 M |
| `sellingGeneralAdmin`      | `SellingGeneralAndAdministrativeExpense`                                                                                                             | `SellingAndMarketingExpense` + `GeneralAndAdministrativeExpense` (al menos una)                                                                       | Microsoft 2026: 34 666 M, el 10,4 % de los ingresos (antes solo las generales: 2,4 %); Accenture: 12 062 M                                                                 |
| `capex`                    | (no hay)                                                                                                                                             | (`PaymentsToAcquirePropertyPlantAndEquipment`, o `...ProductiveAssets`, `...CapitalImprovements`...) + `PaymentsToAcquireEquipmentOnLease` (opcional) | Caterpillar 2025: 2 821 + 1 465 = 4 286 M; el flujo de caja libre baja de 8 918 a 7 453 M                                                                                  |
| `shortTermDebt`            | `DebtCurrent`                                                                                                                                        | `LongTermDebtCurrent` (o `...AndCapitalLeaseObligationsCurrent`) + un solo concepto de préstamos a corto plazo                                        | ver "Deuda"                                                                                                                                                                |

Detalles que salen de los datos reales:

- **Depreciación**: `OtherDepreciationAndAmortization` y `Depreciation` se solapan según la empresa. En
  AMD el primero (750 M) incluye al segundo (521 M, la depreciación de planta de la nota); en
  Accenture el primero es un resto de 7 M frente a 581 M. Se toma el **mayor**, nunca los dos. Sin
  ninguno de los dos no hay suma: la amortización sola sería una cifra parcial. La amortización es
  opcional (una empresa sin intangibles declara solo la depreciación).
- **Amortización de intangibles**: en el 10-K de AMD, `AdjustmentForAmortization` (2 254 M) es la
  línea del flujo de efectivo y `AmortizationOfIntangibleAssets` (2 300 M) la cifra redondeada de una
  nota; en sus 10-Q la línea del flujo es `AmortizationOfIntangibleAssets`. Se prefiere la primera.
  Así el T4 de 2025 de AMD sale 3 004 − 2 253 (9 meses: 556 + 1 697) = **751 M**, coherente con los
  757 M del T1 de 2026; con `Depreciation` + `AdjustmentForAmortization` (2 775 M) habría salido 522 M.
- **Capex de Caterpillar**: la compra de planta y equipo (2 821 M) y el equipo que arrienda a terceros
  (1 465 M) son dos líneas del flujo de efectivo. Finnhub resta ambas para su flujo de caja libre
  (11 % de los ingresos frente al 13 % que salía antes).

### Cómo se reconocen los periodos

Por las fechas `start` y `end` de cada dato, **no** por `fp` ni `fy`, que describen el informe que
presenta el dato (un 10-Q de 2027 repite el año 2026 como comparativo con `fp = Q1`).

- Duraciones (contando los dos extremos): trimestre de 80 a 100 días, año de 350 a 380 (cubre las
  semanas fiscales de 52 y 53 semanas y los trimestres de 13 y 14).
- **Ejercicio fiscal**: dato de duración anual presentado en un formulario `10-K*`. El ejercicio en
  curso (sin 10-K todavía) empieza el día siguiente al último cierre y da sus trimestres.
- **Trimestres de un ejercicio**: los datos de 80 a 100 días y los acumulados que empiezan el primer
  día del ejercicio (a 6 y 9 meses). Su cierre es la fecha en que terminan.
- **Año fiscal** (`fiscalYear`): el `fy` que declaran los informes no es fiable de un año a otro
  (NVIDIA declaró un año de menos en los informes antiguos). Se usa solo para fijar la convención de
  cada empresa en sus últimos 4 ejercicios (año de calendario del punto medio del ejercicio más un
  desfase), y se aplica a todos: así salen consecutivos y sin repetidos.
- **Formularios**: solo `10-K*` y `10-Q*`. La SEC incluye en `companyfacts` datos de otros (por
  ejemplo, las cuentas de retribución de los `DEF 14A`) que se descartan.
- **Informe de origen** (`form`, `filedAt`, `accession`): el 10-K (año y T4) o el 10-Q cuyo periodo
  principal termina en esa fecha, aunque los valores vengan de uno posterior que los reexpresa.
  `filedAt` es medianoche UTC del día de presentación (la SEC solo informa el día).
- `lastFiledAt`: la última presentación de un 10-K o 10-Q con hechos, para detectar informes
  nuevos sin descargar todo.

### Derivación de trimestres

- **Datos directos**: si hay un dato de 80 a 100 días que termina en el cierre del trimestre, se usa
  (`derived: false`).
- **Flujos acumulados** (el flujo de efectivo de los 10-Q, y a veces los resultados): trimestre k =
  acumulado hasta k − trimestres anteriores. AAPL: T1 53 925 M; T2 = 82 627 − 53 925 = 28 702 M;
  T3 = 116 996 − 82 627 = 34 369 M.
- **T4** = año (10-K) − T1 − T2 − T3. Si falta un trimestre intermedio pero hay acumulado a nueve
  meses, año − acumulado. Si faltan los trimestres previos, no hay T4 (no se inventa).
- `derived: true` en la fila si al menos una partida es un cálculo (resta de acumulados, T4, BPA o
  acciones calculados). Los T1 nunca lo son; los T4 casi siempre.
- **Acciones promedio** (`sharesDiluted`): el promedio de un periodo es la media de sus trimestres
  ponderada por los días, así que el del trimestre se despeja:
  `acciones(Tk) = (promedio acumulado × días acumulados − Σ promedio(Ti) × días(Ti)) / días(Tk)`.
- **BPA** (`epsBasic`, `epsDiluted`): el BPA no se puede restar (las acciones cambian). Un trimestre
  sin BPA propio (el T4) se calcula como **utilidad neta del trimestre / acciones promedio del
  trimestre** (las diluidas; si la empresa no las declara, las básicas). Es una aproximación: no
  descuenta dividendos de acciones preferentes. En AAPL da 2.0991 para el T4 de 2026 y Finnhub
  informa 2.10; la resta ingenua (8.98 − 2.84 − 2.01 − 2.02) da 2.11. Con acciones estables como las
  de AAPL la diferencia es pequeña; con cambios grandes de acciones se desvía más (caso sintético de
  los tests: 0.1364 frente a 0.14). Se redondea a 4 decimales.
- **Dividendo por acción**: se suma como un importe (el declarado en el año es la suma de lo
  declarado en cada trimestre).
- **Balance**: es un dato puntual, al cierre de cada periodo (tolera hasta 4 días de diferencia con
  el cierre de los flujos). El balance del T4 es el del año.

### Reexpresiones

Un mismo periodo aparece en varios informes (el del año siguiente lo repite como comparativo). Se
usa el valor del `filed` más reciente (el reexpresado, si lo hubo). Excepciones documentadas:

1. **T4**: el año con el que se calcula es la primera versión presentada en la fecha del último de
   T1 a T3 o después (la "edición" coherente con ellos). Si una empresa reexpresa un año en un 10-K
   posterior pero deja los trimestres como se publicaron, restar el año reexpresado deformaría el
   T4. En los importes por acción y las acciones, donde un split puede cambiar el año sin cambiar
   los trimestres (Walmart, 3 por 1 en 2024), se prueban además las demás versiones y se descarta
   el T4 si ninguna es verosímil (acciones entre la mitad y el doble de los demás trimestres;
   dividendo por acción no negativo y como mucho el triple del mayor).
2. Consecuencia: en un año reexpresado solo en el 10-K, **T1 + T2 + T3 + T4 puede diferir del año**
   (por ejemplo, Berkshire 2016, en el historial completo de la SEC: 223 604 M de los trimestres y
   215 114 M del año reexpresado).

### Deuda

`shortTermDebt` (deuda a corto plazo) y `longTermDebt` (solo la parte **no corriente**) no deben
contar nada dos veces, y las empresas etiquetan la deuda de formas distintas. Reglas, comprobadas
con los datos reales de las 12 empresas de prueba:

- **Corto plazo**: el agregado `DebtCurrent` si el periodo lo trae (NVIDIA, ExxonMobil, Accenture):
  ya incluye el vencimiento corriente y el papel comercial, así que no se suma nada más. Si no, la
  **suma de las partes que existan**: vencimiento corriente de la deuda a largo plazo
  (`LongTermDebtCurrent`) + préstamos a corto plazo. Sin ninguna parte, `null`, no 0 (Rivian,
  Berkshire); un cero declarado se conserva.
  - Los préstamos a corto plazo son **un solo concepto**, el primero que exista:
    `ShortTermBorrowings` (el total) y, si no, `CommercialPaper`, `ShortTermBankLoansAndNotesPayable`,
    `OtherShortTermBorrowings`. Se solapan: `ShortTermBorrowings` y `CommercialPaper` valen lo mismo
    en Walmart y Microsoft, y en JPMorgan el papel comercial es una parte del total.
  - No se usa `LongTermDebtAndCapitalLeaseObligationsCurrent`: en ExxonMobil (2009-2012) no es un
    subconjunto fiable de la deuda corriente (12 227 M frente a 2 787 M de `DebtCurrent`).
  - AAPL 2026: 9 906 M (`LongTermDebtCurrent`) + 1 997 M (`CommercialPaper`) = 11 903 M. WMT 2026:
    3 542 M + 6 596 M (`ShortTermBorrowings`) = 10 138 M.
- **Largo plazo**: `LongTermDebtNoncurrent` y, si no existe, las alternativas. `LongTermDebt`
  (y `...IncludingCurrentMaturities`, `LongTermNotesPayable`, `SeniorLongTermNotes`,
  `UnsecuredLongTermDebt`, `NotesPayable`) **incluyen el vencimiento corriente**: cuando son el
  concepto que resulta y la empresa declara `LongTermDebtCurrent`, se le resta (Apple: `LongTermDebt`
  78 114 M = 9 906 M + 68 208 M). Sin vencimiento corriente declarado se deja el total, sin solapes
  porque entonces tampoco hay parte corriente en `shortTermDebt`. `LongTermDebtAndCapitalLeaseObligations`
  (ExxonMobil, Accenture) ya es la parte no corriente.
- **Los arrendamientos no son deuda**: ni los financieros ni los operativos entran en ninguna de
  las dos partidas.
- **Deuda total** (`totalDebt`) = corto + largo plazo. Si solo existe una de las dos, esa (la otra
  no se declara: el dato falta, no es cero); si ninguna, `null`. Es la que usan `debtToEquity` (también
  en el histórico) y el valor empresa.

### Casos particulares

- **Capital contable de la matriz** (`equity`): `StockholdersEquity`. Si la empresa solo declara el
  total con participaciones no controladoras (AT&T: 122 754 M con 15 979 M de minoritarios; Rivian),
  se le restan los `MinorityInterest` declarados. Así la partida es siempre el capital de los
  accionistas de la matriz, como la utilidad neta (`NetIncomeLoss`) y el valor contable de Finnhub
  (AT&T 106 775 M, Rivian 5 691 M). Antes, el capital de AT&T salía un 15 % inflado, con ROE,
  deuda/capital y P/B un 13 % por debajo de Finnhub cada uno. Sin minoritarios declarados queda el total.
- **Pasivos totales ausentes** (Walmart, Accenture): se calculan como **activos totales − capital
  contable total − patrimonio temporal**. Capital contable total = `StockholdersEquityIncluding
PortionAttributableToNoncontrollingInterest` (si falta, `StockholdersEquity` + `MinorityInterest`);
  patrimonio temporal = `TemporaryEquityCarryingAmountIncludingPortion...` o, si no, la suma de
  `TemporaryEquityCarryingAmountAttributableToParent` y `RedeemableNoncontrollingInterestEquity
CarryingAmount`. Si el resultado es negativo o mayor que los activos, queda `null`. WMT 2026:
  284 668 − 105 887 − 293 = 178 488 M.
- **Bancos** (JPM): sin utilidad operativa, capex, costo de ventas ni activos/pasivos circulantes:
  `null`. **REIT** (O): ingresos totales de `Revenues`, activo fijo en `RealEstateInvestmentProperty
Net` y capex = mejoras de capital (no incluye las adquisiciones de inmuebles).
- **Dos clases de acciones** (Berkshire): sin BPA único ni acciones promedio (la SEC los da por
  clase): `null`. Las acciones en circulación de la portada (`dei:EntityCommonStockSharesOutstanding`,
  el recurso cuando el balance no las declara) solo se aceptan si hay un único valor en el informe y
  difiere menos de un 25 % del promedio de acciones del periodo; así no se confunde una clase con el
  total.
- **IFRS** (TSM y otras con 20-F): `unavailable: { reason: 'Esta empresa presenta sus cuentas en
formato internacional (IFRS), que todavía no admitimos' }`. También hay `unavailable` si la SEC no
  tiene hechos, o si la empresa aún no tiene ningún 10-K.
- **Otra divisa**: la divisa es la unidad monetaria con más datos (casi siempre `USD`).

## Perfil (`parseSubmissions`)

De la ficha de la SEC: `cik`, `legalName`, `sicCode`, `sicDescription`, `fiscalYearEnd` (`MMDD`),
`stateOfIncorporation` y `website` (la SEC lo deja vacío en muchas empresas: entonces no se informa).
Además `latestFiling` (último 10-K o 10-Q de la lista reciente). La industria, las acciones, la
capitalización y la beta salen de Finnhub (`FinnhubClient.getProfile` y `getMetrics`).

## Finnhub

- `getProfile`, `getMetrics`, `getEarningsHistory` (últimos 4 trimestres), `getNextEarnings`
  (ventana de 30 días desde hoy, el máximo del plan gratuito; el más cercano sin BPA real),
  `getRecommendations`, el calendario de resultados de todo el mercado (`getEarningsCalendar`) y las
  noticias (`getMarketNews`, `getCompanyNews`); ver más abajo.
- Unidades de la plataforma: `marketCapitalization` y `shareOutstanding` (millones) en unidades y
  `dividendYieldIndicatedAnnual` (porcentaje) como fracción. `FinnhubMetrics.raw` conserva todas las
  métricas numéricas con las unidades de Finnhub (porcentajes como porcentaje).
- **Fechas**: Finnhub fecha los trimestres con el fin de trimestre de calendario redondeado
  (`2026-09-30`), que no coincide con el cierre fiscal (`2026-09-26`). `alignEarningsToQuarters`
  empareja por año y trimestre fiscales con los trimestres normalizados (y, si la etiqueta no
  coincide, por la fecha más cercana a menos de 10 días), les pone el `periodEnd` fiscal y completa
  `revenueActual` con los ingresos de la SEC.
- El BPA "actual" de `/stock/earnings` es el que usan los analistas (ajustado), no el GAAP. En AAPL
  coincide con el GAAP en tres de cuatro trimestres; en RIVN no (-0.54 frente a -0.659 GAAP del T4
  de 2025).

### Calendario de resultados del mercado (`getEarningsCalendar`)

```ts
const { events, received, truncated } = await finnhub.getEarningsCalendar({
  from: new Date('2026-12-07'),
  to: new Date('2026-12-13'),
});
// events: FinnhubCalendarEvent[] = { symbol, date, hour, fiscalYear, fiscalQuarter,
//   epsEstimate, epsActual, revenueEstimate, revenueActual }
```

Es aparte de `getNextEarnings` (que mira un símbolo y no cambia): `/calendar/earnings` SIN `symbol`, solo
EE.UU. Mismo limitador, clave y errores que el resto; las fechas son el día UTC de cada extremo (ambos
incluidos) y un rango invertido o una fecha inválida dan `bad_request` sin salir a la red ni gastar
cupo. Un cuerpo sin la lista `earningsCalendar` es un error `provider`; una lista vacía, `events: []`.

- **Tope**: Finnhub devuelve como mucho 1 500 filas (`FINNHUB_CALENDAR_MAX_ROWS`) y, si hay más, se
  queda con las de fecha más lejana: las primeras del rango se pierden **sin aviso**. `received` son
  las filas crudas y `truncated` es `received >= 1500`: quien llama debe partir el rango en trozos
  más cortos y volver a pedir.
- **Filas** (descartes sin lanzar): `symbol` con `normalizeSymbol` e `isValidSymbol` de
  `@invertir/shared`; `date` un día real (`2026-02-30` no lo es) dentro del rango pedido.
- **Campos**: `hour` en minúsculas y sin espacios, `bmo` (antes de la apertura), `amc` (tras el cierre) o
  `dmh` (durante la sesión); cualquier otra cosa, y el vacío (el 60 %), `null`. `quarter` entero de 1 a 4
  y `year` entero de 1990 a 2100 (fiscales: en diciembre de 2026 Oracle presenta el Q2 de 2027), si no
  `null`. Los números, finitos (también como texto numérico) o `null`; un ingreso negativo es `null`
  (el BPA sí puede ser negativo). Un campo inválido no descarta la fila.
- **Moneda**: los importes (ingresos y BPA) van en la moneda en que informa la empresa: casi siempre
  dólares, pero las ADR pueden usar la suya (las chinas, yuanes); Finnhub no indica cuál.
- **Duplicados** por (símbolo, día), que Finnhub da de verdad (una fila idéntica dos veces; el mismo día con
  el Q2 de 2027 y el de 2026; el mismo valor en dos días seguidos con distinto año): gana la fila con más datos
  (cada real vale 2 y cada estimado 1); a igualdad, la de (año, trimestre) fiscal mayor; a igualdad,
  la primera. Dos días distintos son dos eventos.
- **Orden**: fecha ascendente y luego símbolo.

### Noticias (`getMarketNews`, `getCompanyNews`)

```ts
const general = await finnhub.getMarketNews('general'); // 'general' | 'crypto' | 'forex' | 'merger'
const apple = await finnhub.getCompanyNews('AAPL', {
  from: new Date('2026-11-30'),
  to: new Date(),
});
// -> FinnhubNewsArticle[]: { providerId, headline, summary | null, source, url, publishedAt }
```

- Comparten con el resto el limitador (50 por minuto) y la ocultación de la clave. `getCompanyNews`
  manda las fechas como el día UTC de cada extremo (`YYYY-MM-DD`, ambos incluidos); un rango
  invertido (por día), una fecha inválida, un símbolo o una categoría inválidos dan `bad_request` sin
  salir a la red ni gastar cupo.
- Un símbolo desconocido da `[]`; Londres (`CSPX.L`) da un `403`, es decir, un error `plan`. Un 200
  con `[]` (a veces pasajero en `/news`) devuelve `[]`: **reintentar es cosa de quien llama**. Una
  respuesta que no es una lista es un error `provider`.
- **Solo lo que se guarda**: sin imagen, y la `category` que trae cada noticia se ignora (no
  coincide siempre con la pedida).
- **Descartes** (sin lanzar, la noticia sale de la lista): sin ID entero positivo de 32 bits, sin
  titular tras la limpieza, con URL que no sea http(s) o lleve usuario o contraseña, o con
  `datetime` no finito, anterior a 2000 o a más de un día en el futuro según el reloj del cliente
  (`now`). Con ID repetido se conserva la primera noticia válida. Salen de la más reciente a la más
  antigua y, a igualdad, con el ID mayor primero.
- **`source`** vacío: el host de la URL sin `www.`. **`url`** es la normalizada (`URL.href`).
- **Titular**: limpio y sin el sufijo ` - Medio`, ` | Medio` (también con raya) SOLO si coincide
  con `source`, sin distinguir mayúsculas. No se recorta.
- **Resumen**: limpio, `null` si queda vacío o no aporta nada sobre el titular (igual, titular más
  el medio, o un recorte, comparando sin mayúsculas, puntuación ni espacios), y recortado a 280
  caracteres como máximo contando la `…`, en límite de palabra y sin partir pares sustitutos.

`cleanNewsText(texto)` (exportada) hace la limpieza, en este orden, y es lineal (una entrada hostil
de 100 000 caracteres tarda milisegundos; no usa expresiones regulares que retrocedan):

0. **Repara el UTF-8 leído como Latin-1** (`repairMojibake`, exportada): algunas fuentes (SeekingAlpha)
   llegan de Finnhub con el apóstrofo `’` como los tres caracteres `â\u0080\u0099` (y `–`, `“`, `”`, el espacio
   duro `Â\u00a0`, los acentos `Ã©`...). Sustituye cada secuencia de un carácter U+00C2-U+00F4 más uno
   a tres de U+0080-U+00BF que sea UTF-8 válido (sin formas sobrelargas, sustitutos ni más de
   U+10FFFF), pero solo si contiene algún carácter U+0080-U+009F o empieza por `Â` o `Ã`: así
   `«CAFÉ»`, `café`, `São Paulo` o `SÃO PAULO` no se tocan. Una sola pasada (un texto codificado dos
   veces pierde un nivel), las secuencias truncadas se dejan y el resultado sigue por 1-5 (un carácter
   reparado que sea de control o bidi se quita; el espacio duro se colapsa). Límite de la regla:
   U+FFFD y el BOM (`ï¿½`, `ï»¿`) no se reparan, porque no se distinguen de texto. Se aplica al titular,
   al resumen y al medio, y por eso el resumen y el titular se comparan ya reparados.
1. Quita los caracteres de control (salvo los espacios), los de dirección bidi, los de ancho cero y
   los sustitutos desparejados, que Postgres rechaza. Va primero para que no camuflen etiquetas.
2. Quita el HTML: `<script>`, `<style>` y comentarios con su contenido; las demás etiquetas, solo
   ellas. Las de bloque (`<p>`, `<br>`, `<div>`...) dejan un espacio y las de línea (`<b>`, `<a>`,
   `<span>`...) no. Una etiqueta o un comentario **sin cerrar** descarta el resto del texto, como
   hacen los navegadores, y un `<` que no abre una etiqueta (`A < B`, `<3`) se conserva.
3. Decodifica UNA vez las entidades: unas 110 con nombre (`&amp; &lt; &gt; &quot; &apos; &nbsp;
&ndash; &mdash; &lsquo; &rsquo; &ldquo; &rdquo; &hellip; &euro; &pound; &trade; &reg; &copy;`,
   letras acentuadas...) y las numéricas decimales y hexadecimales (las `&#128;`-`&#159;` como
   Windows-1252, igual que los navegadores). Un punto de código inválido (`&#0;`, un sustituto, más
   de `10FFFF`) se descarta; lo que no es una entidad (`S&P 500`, `AT&T`, `&foo;`, `&amp` sin `;`)
   queda tal cual. No hay doble decodificación: `&amp;lt;` queda como `&lt;`.
4. Repite 1 y 2 sobre el resultado: el HTML escapado (`&lt;b&gt;hola&lt;/b&gt;`) tampoco deja
   etiquetas a la vista.
5. Colapsa los espacios.

## Ratios (`computeRatios`, `computeRatiosHistory`)

Funciones puras. Porcentajes como fracciones, múltiplos en "veces", `null` si no se puede calcular
(falta un dato o el denominador es cero o negativo).

- **TTM** = suma de los 4 trimestres consecutivos más recientes (cierres separados de 70 a 115 días).
  Si faltan o hay un hueco, se usa el último año (`computeTtm` informa de la `basis`: `quarters` o
  `annual`). El BPA TTM es la suma de los 4 BPA trimestrales; el crecimiento compara con el TTM de
  un año antes (solo si los dos usan la misma base).
- **Balance**: el del último cierre (trimestre o año, el más reciente).
- **P/E** = precio / BPA diluido TTM (el básico si no hay diluido), solo con BPA positivo.
  **P/S** = capitalización / ingresos. **P/B** = capitalización / capital contable.
  Capitalización = la de la fuente si se da, y si no, precio × acciones (las de la fuente o las del
  balance).
- **EV** = capitalización + deuda total (`totalDebt`: corto + largo plazo) − (efectivo + inversiones a
  corto plazo; sin inversiones declaradas, solo el efectivo). **EBITDA** = utilidad operativa +
  depreciación y amortización. **EV/EBITDA** es `null` con EBITDA no positivo o sin deuda (ninguna de
  las dos partes) o efectivo declarados.
- **ROE** y **ROA** = utilidad neta TTM / promedio del capital contable (o de los activos) en los 4
  cierres trimestrales (en base anual, de los dos últimos años; si falta alguno, el último cierre).
  **Si alguno de los capitales promediados no es positivo, el ROE es `null`** (también en el
  histórico): promediar un capital negativo con uno positivo deja un divisor cercano a cero y un ROE sin
  sentido (AMD 2016 salía con -800 %).
- **Margen bruto** = utilidad bruta / ingresos; si la empresa no declara la utilidad bruta pero sí el
  costo de ventas (Walmart, Accenture, Pfizer, Caterpillar), (ingresos − costo de ventas) / ingresos.
  Los estados no guardan una utilidad bruta que la empresa no declara: la regla es solo del ratio.
- **Deuda/patrimonio** = deuda total (corto + largo plazo) / capital contable. **Liquidez** = activos circulantes
  / pasivos circulantes. **Flujo de caja libre / capitalización**. **Dividendo** = dividendo por
  acción TTM / precio. **Pago** = dividendos pagados TTM / utilidad neta TTM.
- **Patrimonio negativo**: P/B, ROE y deuda/patrimonio son `null`.
- `computeRatiosHistory(rows, 'annual' | 'quarter')`: márgenes, ROE, ROA, deuda/patrimonio y
  liquidez de cada periodo, sin precio. Los márgenes son del propio periodo; el ROE y el ROA usan el
  año (promedio del cierre y el anterior) o, en trimestres, los 4 trimestres que terminan en ese.

### Validación contra Finnhub (12 empresas)

`test/finnhub-validation.test.ts` compara el TTM de AAPL, MSFT, NVDA, AMD, WMT, KO, ACN, XOM, PFE, T,
CAT y RIVN con las métricas de Finnhub (`/stock/metric`), con capturas reales del 7 de diciembre de
2026, y las series por periodo de Finnhub (EBITDA, ventas y administración / ventas, márgenes, liquidez,
flujo de caja libre, valor contable y BPA de los últimos 4 trimestres y del último año). Es un test
permanente: toda diferencia mayor del **5 %**, o un `null` nuestro donde Finnhub tiene dato, tiene que
estar en la lista de excepciones del test con su causa, y el test comprueba que la diferencia sigue
donde se documentó. Una diferencia nueva sin explicar hace fallar el test (o es un error nuestro, o
una definición distinta que hay que documentar). Las fórmulas no se ajustan para que cuadren. Para
imprimir la tabla: `PRINT_VALIDATION_TABLE=1 pnpm --filter @invertir/fundamentals test finnhub-validation`.

Precio y capitalización de `profile2`. Diferencia relativa de nuestro TTM frente a Finnhub (`-` = sin
dato en ambos; **negrita** = diferencia mayor del 5 % o `null` nuestro, todas explicadas abajo):

|      | BPA       | Mg. bruto | Mg. oper. | Mg. neto | ROE  | ROA  | Liquidez  | Deuda/patr. | EV/EBITDA | P/E       | Ing. YoY  |
| ---- | --------- | --------- | --------- | -------- | ---- | ---- | --------- | ----------- | --------- | --------- | --------- |
| AAPL | -0,1      | 0,0       | 0,0       | 0,0      | 0,0  | 0,0  | 0,0       | 0,0         | -0,4      | +1,0      | 0,0       |
| MSFT | 0,0       | 0,0       | +0,1      | 0,0      | 0,0  | 0,0  | 0,0       | **-66,7**   | **-5,9**  | +0,3      | 0,0       |
| NVDA | **-15,0** | -0,3      | -0,5      | +1,8     | +3,2 | +4,2 | **+12,4** | **+20,0**   | **+18,9** | **+18,7** | **-10,7** |
| AMD  | -0,1      | 0,0       | 0,0       | 0,0      | 0,0  | 0,0  | 0,0       | 0,0         | **-18,0** | +1,5      | 0,0       |
| WMT  | +0,1      | +1,6      | -0,1      | +0,1     | 0,0  | 0,0  | 0,0       | **-10,6**   | -3,0      | -2,0      | 0,0       |
| KO   | +0,1      | 0,0       | -4,8      | 0,0      | 0,0  | 0,0  | 0,0       | 0,0         | +4,6      | +0,1      | +0,1      |
| ACN  | +0,1      | 0,0       | 0,0       | 0,0      | 0,0  | 0,0  | 0,0       | 0,0         | **+8,8**  | +4,5      | +0,1      |
| XOM  | 0,0       | **null**  | **null**  | -2,1     | 0,0  | 0,0  | 0,0       | 0,0         | **null**  | **+13,5** | -2,6      |
| PFE  | +0,4      | -2,0      | **null**  | 0,0      | 0,0  | +0,2 | 0,0       | 0,0         | **null**  | +0,8      | +0,6      |
| T    | -1,1      | **null**  | 0,0       | 0,0      | 0,0  | +0,1 | 0,0       | 0,0         | 0,0       | **+5,2**  | +0,1      |
| CAT  | 0,0       | -1,0      | 0,0       | 0,0      | 0,0  | 0,0  | 0,0       | **null**    | **null**  | +1,0      | 0,0       |
| RIVN | +0,1      | 0,0       | 0,0       | 0,0      | 0,0  | 0,0  | 0,0       | -2,2        | -         | -         | 0,0       |

Otros ratios del mismo test: P/S y P/B dentro del 5 % salvo XOM (+8,6 % y +11,0 %) y NVDA; pago de
dividendo salvo PFE (+194 %) y NVDA; rendimiento por dividendo salvo KO (-19,6 %), T (-5,8 %), XOM
(-12,3 %), ACN (`null`) y NVDA; crecimiento del BPA dentro del 5 % en todas.

**Errores nuestros que salieron de esta validación (corregidos)**

| Error                                                                                                                     | Síntoma frente a Finnhub                                                                                                   | Corrección                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| D&A repartida (AMD: `Depreciation` 521 M + `AdjustmentForAmortization` 2 254 M, o en los 10-Q otros dos conceptos)        | AMD: EV/EBITDA `null` (D&A de los 10-Q `null`) y D&A del 10-K cinco veces baja; Microsoft y Accenture, EBITDA -4 % a -12 % | Suma por periodo de las partes (ver "Partidas repartidas")                                       |
| Ventas, generales y administración: solo `GeneralAndAdministrativeExpense`                                                | Microsoft 2,4 % de los ingresos frente al 10,4 %; Accenture 6,5 % frente al 16,3 %                                         | Suma de ventas y marketing + generales y administración                                          |
| Capex de Caterpillar sin el equipo arrendado a terceros                                                                   | FCF/ingresos 13,2 % frente al 11,0 % (1 465 M de capex que faltaban)                                                       | `PaymentsToAcquireEquipmentOnLease` se suma al capex                                             |
| Capital contable con minoritarios (AT&T 122 754 M; Rivian 5 718 M)                                                        | AT&T: ROE -12,7 %, deuda/patrimonio -13,0 % y P/B -13,0 % frente a Finnhub                                                 | Se le restan los `MinorityInterest`: 106 775 M y 5 691 M, igual que el valor contable de Finnhub |
| Deuda corriente de Coca-Cola en `LongTermDebtAndCapitalLeaseObligationsCurrent` (4 923 M) y `NotesAndLoansPayable` (73 M) | Deuda corta `null`; deuda/patrimonio -12,0 %                                                                               | Esos conceptos se leen (solo si no hay `DebtCurrent`)                                            |
| Dividendo por acción de Caterpillar: dividendo declarado solo en el T2 y el T4; el T1 no tiene dato                       | TTM `null`; rendimiento por dividendo `null` frente al 1,06 %                                                              | El T1 sale del acumulado a seis meses menos el T2 (0)                                            |
| Margen bruto `null` en Walmart, Accenture, Pfizer y Caterpillar (declaran costo de ventas, no utilidad bruta)             | `null` donde Finnhub tiene 24,9 %, 32,1 %, 74,9 % y 35,1 %                                                                 | (ingresos − costo de ventas) / ingresos en el ratio (25,3 %, 32,0 %, 73,4 %, 34,8 %)             |
| ROE con un capital que cambia de signo                                                                                    | AMD 2016: -800 %                                                                                                           | `null` si algún capital del promedio no es positivo                                              |
| (de la validación) comparar con `pbQuarterly` en lugar de `pb`                                                            | P/B -12 % a -28 % falsos                                                                                                   | Se compara con `pb` (el del precio actual)                                                       |

**Diferencias mayores del 5 %, explicadas (definiciones distintas, no errores)**

- **NVDA, todas las del TTM**: Finnhub ya incluye el trimestre cerrado el 2026-10-25 (T3 del ejercicio
  2027, publicado en noviembre); el `companyfacts` de la SEC llega al 2026-07-26 (el 10-Q posterior no
  está). Con el último trimestre que comparten (2026-07-26), las series por periodo coinciden (márgenes,
  liquidez, EBITDA y BPA, al 0,5 %). El test lo comprueba con el último periodo de las series de Finnhub.
- **Arrendamientos financieros en la deuda** (MSFT, WMT): Finnhub suma a la deuda los arrendamientos
  financieros; la deuda de la plataforma es la financiera (corto + largo plazo), sin arrendamientos.
  MSFT: (35 481 + 70 973 M de `FinanceLeaseLiability`) / 470 509 M = 0.2262, el 0.2263 de Finnhub (nosotros:
  0.0754). WMT: (57 460 + 6 832 M) / 100 223 M = 0.6415, igual que Finnhub (0.5733 nosotros). Con los
  arrendamientos en el EV, el EV/EBITDA de Microsoft queda a menos del 5 %. Es una decisión de
  definición: el contrato de `@invertir/shared` no tiene una partida de arrendamientos.
- **EBITDA de AMD** (EV/EBITDA -18,0 %): el EBITDA de Finnhub suma al EBIT solo ~1 148 M de D&A en los
  últimos cuatro trimestres (277 + 284 + 290 + 297 M), sin la amortización de adquisiciones (2 254 M
  en 2025); la D&A del flujo de efectivo que usamos es de 3 046 M (EBITDA 11 096 M frente a 9 198 M).
  El EBIT de AMD ya descuenta esa amortización, así que nuestro EBITDA es el completo.
- **EBITDA de Accenture** (+8,8 %): la D&A de Finnhub (2 355 M) incluye la amortización de los
  activos por arrendamiento ("Depreciation, amortization and other" del flujo de efectivo, que Accenture
  etiqueta con un concepto propio); con conceptos estándar solo hay 1 239 M (depreciación 581 M +
  intangibles 659 M).
- **Rendimiento por dividendo de KO** (-19,6 %) **y T** (-5,8 %): Finnhub cuenta los dividendos por fecha de
  pago (`dividendPerShareTTM`: KO 2.6104, es decir 5 pagos en 12 meses; T 1.1442) y nosotros los
  declarados (KO 2.10; T 1.11). Con el mismo dividendo el rendimiento coincide; el dividendo indicado
  anual de Finnhub (KO 2.12) concuerda con el nuestro.
- **Foto de precio distinta** (XOM, T): las métricas de Finnhub no están calculadas al mismo precio que
  su perfil. XOM: capitalización de 688 133 M en las métricas y 763 793 M en el perfil (+11 %), así que
  P/E, P/S, P/B y rendimiento por dividendo salen +13,5 %, +8,6 %, +11,0 % y -12,3 %; con la
  capitalización de las métricas, P/S, P/B y P/E quedan a menos del 5 % (el test lo comprueba). T: el
  `peTTM` equivale a un precio de 22.01 y el perfil a 22.90 (+5,2 %).
- **Ingresos de XOM** (-2,6 % en el crecimiento y -2,1 % en el margen neto): `Revenues` es el "total de
  ingresos y otros ingresos" (396 627 M TTM); Finnhub usa las ventas (388 227 M).
- **Pago de dividendo de PFE** (+194 %): el `payoutRatioTTM` de Finnhub (82,6 %) no es dividendos /
  utilidad neta: equivale a 1.72 de dividendo sobre un BPA de 2.083 (no el GAAP, 0.70). El
  `payoutRatioAnnual` de Finnhub (125,75 %) sí es dividendos pagados / utilidad neta, como el nuestro (el
  test lo comprueba con el año 2025).
- **`null` nuestros** (la empresa no declara el dato con conceptos estándar): XOM (costo de ventas,
  utilidad bruta y utilidad operativa), PFE (utilidad operativa: su estado de resultados no tiene esa
  línea), T (costo de ventas), CAT (la deuda consolidada solo está en el 10-K: en los 10-Q de
  companyfacts no hay; sin deuda del último trimestre no hay deuda/patrimonio ni EV), ACN (el 10-K no
  declara el dividendo anual ni el del T4). Finnhub calcula esos datos con su propia clasificación.
- **Series por periodo**: Finnhub reparte entre trimestres de forma distinta algunos cargos (Microsoft,
  Coca-Cola: "otros cargos operativos" de 1 261 M en 2025, cuya suma a 12 meses sí concuerda al
  4,6 %); resta ~60 M al trimestre de las ventas y administración de Rivian (572 M) y suma otra D&A en Rivian
  (el EBITDA de Finnhub, -3 292 M en 2025, frente a nuestro -2 801 M, es negativo en los dos y no entra en
  ningún ratio); la serie de ExxonMobil incluye en SG&A otros gastos (8 000 M frente a 2 677 M declarados);
  el margen bruto del T2 de 2027 de Walmart en Finnhub (24,6 %) rompe su propia serie (25,1 % a 25,3 % en los
  demás trimestres).
- **BPA pequeño**: el BPA trimestral que declaran las empresas está redondeado a centavos (AT&T 0.12 frente
  a 0.13); el test usa 1,1 centavos de tolerancia.

## Limitaciones

- **Deuda**: es la deuda financiera (corto + largo plazo). No incluye arrendamientos (financieros ni
  operativos) ni participaciones no controladoras. Finnhub suma los arrendamientos financieros a la
  deuda: en Microsoft (70 973 M frente a 35 481 M de deuda) la deuda/patrimonio sale 0,075 frente a su
  0,226 (ver la validación); en empresas con muchos arrendamientos (Rivian, comercio minorista) el EV
  queda por debajo.
  Sin ninguna de las dos partes declarada (Berkshire, o una empresa sin deuda) el EV y EV/EBITDA son
  `null`. Las inmobiliarias (O) no clasifican el balance: sus bonos entran como largo plazo
  (`NotesPayable`) y solo el papel comercial como corto plazo; los préstamos a plazo (`LoansPayable`)
  y las hipotecas (`SecuredDebt`) no se suman.
- **Bancos**: en JPMorgan sale un número (deuda a corto y largo plazo / capital: 1,43 en el
  trimestre de septiembre de 2026, 1,38 en 2025), pero **no es significativo**. La financiación de un
  banco son los depósitos, que no son deuda financiera; y el EV y EV/EBITDA no se calculan
  (sin utilidad operativa). Para entidades financieras (SIC 6000-6799) conviene que quien muestre los
  ratios oculte deuda/patrimonio y EV/EBITDA o los marque como no comparables.
- **Splits y reexpresiones antiguas**: los importes por acción y las acciones de ejercicios
  anteriores a un split vienen como los publicó la empresa (la SEC solo reexpresa los comparativos
  del último año): una serie larga de BPA puede tener un salto en el split. El T4 y los
  trimestres calculados con cifras mezcladas se descartan (ver "Reexpresiones"); no se ajusta nada
  retroactivamente.
- **BPA del T4** y **utilidad neta**: aproximación sin dividendos preferentes (ver arriba).
- **Utilidad bruta**: Walmart, Accenture, Pfizer y Caterpillar no la declaran y los estados la dejan
  `null` (no se inventa); solo el margen bruto del ratio usa ingresos − costo de ventas. En Walmart los
  ingresos incluyen las cuotas de membresía, así que no es la "utilidad bruta" que publica la empresa
  (25,3 % frente al 24,9 % de Finnhub, que hace la misma cuenta). ExxonMobil y AT&T no declaran costo de ventas.
- **Depreciación y amortización**: es la de los conceptos estándar. Microsoft solo da cifras redondeadas
  de las notas (depreciación 34 300 M, amortización 4 700 M); Accenture no etiqueta con un concepto
  estándar la amortización de activos por arrendamiento que incluye su línea del flujo de efectivo
  (1 239 M frente a ~2 355 M); en AMD se suman las dos partes del flujo de efectivo. Las empresas
  que reparten la D&A en conceptos que no están en `concepts.ts` salen con la parte que sí está.
- **Deuda de las empresas cuyos 10-Q no la traen sin dimensiones** (Caterpillar): `null` en los trimestres,
  con lo que faltan deuda/patrimonio y EV/EBITDA, aunque el 10-K sí la tiene.
- Empresas con **IFRS** (20-F, 40-F): no admitidas. Empresas **sin ningún 10-K** (salidas a bolsa
  recientes): no disponibles hasta que presenten el primero.
- Los ejercicios anteriores a 2009 (antes de XBRL) no existen en la SEC y los primeros con XBRL
  (2009 a 2011) traen menos partidas. El paquete devuelve todo lo que hay; el worker decide cuántos
  años guarda.
- El BPA diluido de empresas sin acciones diluidas declaradas (XOM) se calcula con las básicas.

## Tests y fixtures

`pnpm test` no usa la red: todo sale de `test/fixtures`, capturas reales de la SEC y de Finnhub de
17 empresas (AAPL, MSFT, NVDA, AMD, JPM, WMT, KO, PFE, T, CAT, XOM más su CIK predecesor, ACN, RIVN, O,
BRK-B y TSM). Las excepciones son las noticias (`news_general`, `news_crypto`, `company-news_AAPL`) y
el calendario del mercado (`calendar_market`): son **inventadas** (el repositorio es público; ni
titulares ni empresas ni cifras reales), con la forma de la respuesta de Finnhub y sus casos raros.
Noticias: HTML, entidades, resúmenes vacíos o de 5 300 caracteres, titulares de Reuters con su sufijo,
ID repetido, URL `http`, medio vacío y caracteres bidi. Calendario: símbolos con punto, horas vacías,
valores `null`, ingresos de 7,6e10 y los tres tipos de duplicados. El caso del tope (1 500 filas) se
genera en el test. No las toca `fixtures:trim`.

### Recortar fixtures nuevas

Las respuestas reales de `companyfacts` pesan de 1 a 8 MB cada una. `scripts/trim-fixtures.mjs` deja
solo lo que usa el mapeo (los conceptos de `src/sec/concepts.ts`), sin etiquetas ni `frame`, y solo
los últimos 7 ejercicios (`--years`):

```sh
pnpm --filter @invertir/fundamentals build          # el script lee dist/sec/concepts.js
node packages/fundamentals/scripts/trim-fixtures.mjs <carpeta-de-capturas> [--years 7]
```

La carpeta de capturas tiene `sec/company_tickers.json`, `sec/facts_<SIMBOLO>.json`
(`XOM_anterior` para el CIK predecesor), `sec/submissions_<SIMBOLO>.json` y
`finnhub/<endpoint>_<SIMBOLO>.json` (descargados con los clientes o con `curl` y el `User-Agent`).
La salida es determinista. Los `companyfacts` recortados se guardan **comprimidos**
(`facts_<SIMBOLO>.json.gz`, 0,26 MB las 17 empresas, frente a 5,9 MB en una línea y unos 12 MB
formateados con Prettier, que `pnpm format:check` exige a todo `.json`). Los JSON de Finnhub de las 12
empresas de la validación (métricas con una serie reducida y perfil) son JSON normal, 0,13 MB. Para leer uno:

```sh
gunzip -c test/fixtures/sec/facts_AAPL.json.gz | jq '.facts["us-gaap"].Revenues'
```

Si cambia `concepts.ts` (un concepto nuevo), hay que volver a recortar: el script solo conserva los
conceptos que conoce.
