# Plan — Invertir Pro

Aplicación web de mercados financieros para consultar cotizaciones, ver gráficos y analizar acciones, con funciones similares a las de un portal como investing.com (portada de mercados, ficha de cada activo, análisis técnico, fundamentales, calendarios, screener, watchlists, portafolio y alertas).

> **Límites importantes**
> - Se replican *funcionalidades*, no la marca, el diseño ni los contenidos de investing.com. Identidad visual propia.
> - **No se extraen datos de investing.com** (scraping): sus términos lo prohíben. Todos los datos vienen de proveedores con licencia.
> - La app muestra información, no da asesoría de inversión. Llevará un aviso visible y dirá cuánto retraso tiene cada dato.

---

## 1. Funcionalidades

### 1.1 Portada de mercados
- Índices principales de EE.UU.: S&P 500, Nasdaq, Dow Jones y Russell 2000. Si el plan del proveedor no incluye índices, se muestran con sus ETF equivalentes (SPY, QQQ, DIA, IWM).
- Divisas (EUR/USD, USD/MXN…), materias primas (oro, petróleo…), cripto y bonos del Tesoro de EE.UU.
- Mayores alzas, mayores bajas y acciones más negociadas.
- Mini-gráfico (sparkline) en cada fila.
- Titulares de noticias y próximos eventos del calendario.

### 1.2 Ficha de activo (acción)
Cabecera en tiempo real con precio, cambio, cambio %, rango del día, rango de 52 semanas, volumen, capitalización y P/E. Pestañas:

| Pestaña | Contenido |
|---|---|
| Resumen | Datos clave, mini-gráfico, resumen técnico, noticias recientes |
| Gráfico | Gráfico interactivo completo (ver §2) |
| Datos históricos | Tabla OHLCV por día, semana o mes, rango de fechas y descarga CSV* |
| Finanzas | Estado de resultados, balance y flujo de efectivo, anuales y trimestrales |
| Ratios | Valoración, rentabilidad, liquidez y endeudamiento (P/E, EV/EBITDA, ROE, ROIC, márgenes…) |
| Dividendos | Historial, rendimiento y fechas ex-dividendo |
| Resultados | EPS e ingresos reales frente a estimados, próxima fecha de reporte |
| Análisis técnico | Resumen de señales, medias móviles, osciladores y puntos pivote (ver §1.3) |
| Perfil | Descripción, sector, industria, empleados, directivos y sitio web |
| Noticias | Noticias del activo |

\* Solo si la licencia del proveedor permite la redistribución.

### 1.3 Análisis técnico
- **Resumen** por temporalidad (5m, 15m, 1h, 5h, 1D, 1S, 1M): Compra fuerte / Compra / Neutral / Venta / Venta fuerte, con indicador tipo velocímetro.
- **Medias móviles**: MA5, MA10, MA20, MA50, MA100 y MA200, simples y exponenciales, cada una con su señal.
- **Osciladores**: RSI(14), Estocástico, StochRSI, MACD, ADX, Williams %R, CCI, ATR, ROC, Ultimate Oscillator y Bull/Bear Power.
- **Puntos pivote**: clásico, Fibonacci, Camarilla, Woodie y DeMark.
- Las reglas de cada señal (por ejemplo, RSI > 70 indica sobrecompra) se documentan y se configuran en un solo lugar.

### 1.4 Descubrimiento
- **Buscador global** con autocompletado por símbolo, nombre o ISIN.
- **Screener**: filtros por país, bolsa, sector, industria, capitalización, P/E, rendimiento por dividendo, cambio %, RSI, volumen…; columnas configurables; filtros guardables.
- **Calendarios**: económico (importancia, dato real, previsión y anterior), resultados, dividendos, splits y salidas a bolsa.
- **Noticias**: agregadas del proveedor, siempre con su fuente.
- **Herramientas**: mapa de calor del mercado (por sector o índice), conversor de divisas y comparador de acciones.

### 1.5 Funciones de usuario
- **Favoritos** (pedido el 2026-12-01; ver Fase 3B): una estrella en las acciones y los ETF para marcarlos como favoritos, y una sección "Mis favoritos" al principio de la portada, con precios en vivo. Un favorito pasa a estar en seguimiento automáticamente, porque el plan gratuito solo da datos de los seguidos.
- Registro e inicio de sesión.
- **Watchlists**: varias listas, cotizaciones en vivo y columnas configurables.
- **Portafolio**: registro manual de compras, ventas y dividendos; posiciones, costo promedio, ganancia o pérdida realizada y no realizada, gráfico del valor del portafolio y de su distribución.
- **Alertas** de precio, de cambio % o de indicador (por ejemplo, RSI < 30), con aviso en la app y por correo.
- Guardado de la configuración de gráficos (indicadores, temporalidad y tipo).

### 1.6 Fuera del MVP (fases posteriores)
Herramientas de dibujo en el gráfico, comentarios y comunidad, planes de pago, app móvil y análisis profundo de forex o cripto.

---

## 2. Gráficos

### 2.1 Gráfico de precio (componente principal)
- **Tipos**: velas, OHLC, línea, área, Heikin-Ashi y barras de volumen.
- **Intervalos**: 1m, 5m, 15m, 30m, 1h, 4h, 1D, 1S y 1M.
- **Rangos rápidos**: 1D, 5D, 1M, 3M, 6M, YTD, 1A, 5A y Máx.
- **Indicadores superpuestos**: SMA, EMA, Bandas de Bollinger, VWAP y Parabolic SAR.
- **Paneles inferiores**: volumen, RSI, MACD, Estocástico, ATR y OBV.
- **Comparación** con otro símbolo o índice en % de cambio.
- Cursor en cruz con los valores OHLC y la leyenda de indicadores; zoom y desplazamiento; actualización en vivo de la última vela.
- Modo claro y oscuro.

**Librería recomendada**: TradingView *Lightweight Charts*. Es de código abierto (Apache 2.0), muy rápida con series largas y está pensada para datos financieros. Su licencia pide atribución a TradingView. No trae herramientas de dibujo; se pueden añadir después con su API de *plugins/primitives*.
Alternativa: *TradingView Advanced Charts*, que sí trae dibujo y más de 100 indicadores. Es gratuita, pero hay que solicitarla y su licencia es restrictiva. Ver la decisión D4.

### 2.2 Gráficos de análisis (ECharts)
- Barras de ingresos, utilidad neta y EPS (anual y trimestral).
- Líneas de márgenes (bruto, operativo y neto) a lo largo del tiempo.
- EPS real frente a estimado (sorpresa de resultados).
- Historial de dividendos y rendimiento.
- Mapa de calor del mercado (treemap por sector, coloreado por cambio %).
- Velocímetro del resumen técnico.
- Portafolio: línea de valor en el tiempo y dona de distribución por activo o sector.
- Sparklines en tablas (portada, watchlists y screener).

---

## 3. Arquitectura y stack

```
            ┌──────────────┐  REST + WebSocket   ┌──────────────┐
 Navegador ─▶ apps/web     │────────────────────▶│ apps/api     │──▶ PostgreSQL + TimescaleDB
            │ Next.js (SSR)│                     │ NestJS       │──▶ Redis (caché, pub/sub)
            └──────────────┘                     └──────┬───────┘
                                                        │ BullMQ (colas en Redis)
                                                 ┌──────▼───────┐
                                                 │ apps/worker  │──▶ Proveedor(es) de datos
                                                 │ ingesta/jobs │    (vía adaptador)
                                                 └──────────────┘
```

| Capa | Elección | Motivo |
|---|---|---|
| Monorepo | pnpm workspaces + Turborepo | Tipos compartidos entre frontend y backend |
| Frontend | Next.js (App Router) + TypeScript + Tailwind | SSR para el SEO de las fichas de activo |
| Estado y datos en el cliente | TanStack Query + Zustand | Caché de peticiones y estado de la UI |
| Gráficos | Lightweight Charts + ECharts | Ver §2 |
| Backend | NestJS + TypeScript | Modular; guards, pipes y WebSocket gateways |
| ORM | Prisma (migraciones en SQL crudo para TimescaleDB) | Tipado y migraciones |
| Base de datos | PostgreSQL + TimescaleDB | Hypertables y agregados continuos para series OHLCV |
| Caché y tiempo real | Redis (caché de cotizaciones, pub/sub y colas BullMQ) | Baja latencia |
| Tiempo real | Socket.IO (gateway de NestJS) con una sala por símbolo | Envía cotizaciones a los clientes suscritos |
| Autenticación | JWT de acceso + refresh token en cookie httpOnly; contraseñas con argon2 | Estándar y seguro |
| Pruebas | Vitest/Jest (unitarias) + Playwright (e2e) | |
| Infraestructura | Docker Compose en desarrollo; Dockerfiles + GitHub Actions para CI | |

### 3.1 Estructura del repositorio
```
invertir-pro/
├── apps/
│   ├── web/          # Next.js
│   ├── api/          # NestJS (REST + WebSocket)
│   └── worker/       # NestJS standalone: jobs BullMQ de ingesta, indicadores y alertas
├── packages/
│   ├── shared/       # Tipos, DTOs, enums y esquemas zod compartidos
│   ├── indicators/   # Indicadores técnicos en TypeScript puro, sin dependencias, con tests
│   ├── fundamentals/ # Estados financieros, ratios y fuentes (SEC EDGAR y Finnhub)
│   ├── portfolio/    # Posiciones, ganancias, serie diaria y validación de operaciones (cálculo puro)
│   ├── alerts/       # Valor observado y máquina de estados de las alertas (cálculo puro)
│   └── market-data/  # Interfaz MarketDataProvider + adaptadores (real y mock)
├── prisma/           # Esquema y migraciones
├── docker-compose.yml
└── docs/
```

### 3.2 Fuentes de datos
Todo el acceso a datos pasa por una interfaz `MarketDataProvider` (cotizaciones, velas, fundamentales, calendarios y noticias). Así se puede cambiar o combinar proveedores sin tocar el resto, y existe un **adaptador mock** con datos sintéticos para desarrollar y probar sin gastar cuota de API.

**Alcance de mercados: solo EE.UU.** (decidido el 2026-11-30; la Bolsa Mexicana queda fuera).

| Necesidad | Fuente |
|---|---|
| Cotizaciones y velas (acciones y ETF de EE.UU.) | **Twelve Data** |
| Fundamentales (estados financieros) | Twelve Data, plan Pro o superior; alternativa: Financial Modeling Prep |
| Noticias y calendario de resultados | **Finnhub**, plan gratuito (comprobado el 2026-12-07) |
| Calendario económico | Fuera: no hay fuente gratuita |
| Tipo de cambio USD/MXN (conversor) | API SIE de Banxico (oficial y gratuita, con token; hay que citar la fuente) |

Lo que se comprobó de Twelve Data (2026-11-30):
- El plan gratuito **Basic** (8 créditos/min, 800/día) incluye NYSE y Nasdaq en tiempo real. Basta para desarrollar.
- **Licencia**: Basic no permite uso comercial. Para mostrar datos a usuarios de una web pública hace falta un plan de empresa (**Venture**, desde $149 USD/mes, o $124 USD/mes con pago anual), y la redistribución requiere un acuerdo aparte. Antes de publicar hay que contratarlo y confirmar las condiciones.
- Los estados financieros (resultados, balance y flujo) se incluyen desde el plan Pro (en planes de empresa, desde Venture).

**ETF UCITS en Londres y Xetra** (decidido el 2026-11-30): ETF domiciliados en Irlanda que replican índices de EE.UU. (CSPX, VUAA, IWDA, EQQQ…). Vienen de **Alpha Vantage** (plan gratuito):
- Límites: 25 peticiones/día y 1 petición/segundo.
- Solo hay velas diarias, con unos 1 día de retraso; no hay intradía.
- `TIME_SERIES_DAILY` devuelve las velas y, de las dos últimas, se calcula la cotización: **1 petición por ETF al día**.
- `SYMBOL_SEARCH` también consume cuota, así que la búsqueda va primero contra la BD.
- Se comprobó con `CSPX.LON` (búsqueda, cotización y velas).

**Símbolo canónico**: los instrumentos de EE.UU., forex y cripto usan el ticker tal cual (`AAPL`, `BRK.B`, `EUR/USD`). Los de bolsas europeas llevan sufijo de bolsa: `.L` Londres, `.DE` Xetra, `.AS` Ámsterdam (`CSPX.L`, `EXUS.DE`). Cada adaptador traduce al formato de su proveedor (Alpha Vantage: `CSPX.LON`, `EXUS.DEX`). Así `symbol` sigue siendo único aunque el mismo ticker cotice en varias bolsas.

**Enrutado** (con `MARKET_DATA_PROVIDER=live`; con `mock`, que es el valor por defecto, todo es simulado):
- **Alpha Vantage**: SOLO valores domiciliados en Irlanda (ISIN que empieza por `IE`) que cotizan en bolsas europeas. Como Alpha Vantage no da el ISIN, se usa una lista curada en código (`packages/market-data`) con símbolo canónico, ISIN y símbolo del proveedor:
  - CSPX.L (IE00B5BMR087), VUAA.L (IE00BFMXXD54), VUSA.L (IE00B3XXRP09), IWDA.L (IE00B4L5Y983), EQQQ.L (IE0032077012), CNDX.L (IE00B53SZB19), VWRA.L (IE00BK5BQT80) y EXUS.DE (IE0006WW1TQ4, Xtrackers MSCI World ex USA, en EUR en Xetra, como lo tiene el usuario en eToro).
  - El 2026-12-09 EXUS sustituyó a SXR8.DE, que era el mismo fondo que CSPX.L en EUR. Primero entró la línea de Londres en USD (EXUS.L) y, ese mismo día, el usuario pidió cambiarla por la de Xetra en EUR. Las velas de SXR8.DE y de EXUS.L se conservan en la BD, pero ya no se siguen.
- **Twelve Data**: todo lo demás (acciones y ETF de EE.UU., forex y cripto). Las empresas domiciliadas en Irlanda que cotizan en EE.UU. (ACN, MDT, LIN…) se quedan aquí, en tiempo real y sin gastar la cuota de Alpha Vantage.
- Los valores de bolsas europeas no irlandeses quedan fuera del catálogo.

El proyecto es **solo para pruebas y uso local**: las licencias comerciales no aplican. Yahoo Finance se descartó porque no tiene API oficial y exige esquivar sus protecciones anti-bot.

Variables de entorno (las añade el usuario en `.env`; nunca se suben al repositorio): `TWELVE_DATA_API_KEY`, `ALPHA_VANTAGE_API_KEY` y `BANXICO_TOKEN`.

### 3.3 Modelo de datos (tablas principales)
- `exchanges`, `instruments` (símbolo, bolsa, nombre, tipo, país, moneda, sector, industria, ISIN y símbolo del proveedor)
- `candles_1m` y `candles_1d` (hypertables). Los intervalos 5m, 15m, 30m, 1h y 4h se calculan desde `candles_1m`, y 1S y 1M desde `candles_1d`, con `time_bucket` al consultar. Los agregados continuos quedan como optimización para cuando el volumen de datos lo pida.
- `quotes_latest` (respaldo en BD; la fuente rápida es Redis)
- `financial_statements` (tipo, periodo, fecha fiscal y datos en jsonb), `ratios_snapshot`, `company_profiles`
- `dividends`, `splits`, `earnings_reports` (resultados de cada acción, Fase 4)
- `earnings_calendar` (calendario de resultados de todo el mercado) y `earnings_calendar_sync` (estado de la descarga)
- `news_articles` + `news_instruments`, `news_feeds` (estado de cada categoría general) y `news_status` (estado de la carga por instrumento)
- `favorites`
- `transactions` (compra, venta, dividendo o split; cantidad, precio, comisión, fecha y tipo de cambio opcional)
- `alerts` (tipo, condición, umbral, estado, si está en espera y último disparo), `notifications`
- Con cuentas (Fase 5B): `users`, `refresh_tokens`, `watchlists`, `watchlist_items`
- `saved_screens` (filtros guardados con nombre, sin usuario, como `favorites`; Fase 6C) y `chart_layouts` (jsonb)

### 3.4 API (REST `/api/v1`)
- `GET /instruments/search?q=`
- `GET /instruments/:symbol` (también `/quote`, `/candles?interval=&from=&to=`, `/technical?interval=`, `/financials?statement=&period=`, `/ratios`, `/dividends`, `/earnings`, `/profile` y `/news`)
- `GET /markets/overview`, `GET /markets/movers?type=gainers|losers|active`, `GET /markets/heatmap?index=`
- `GET /screener?…` (los filtros van en la URL, como en la web) y CRUD de `/screener/saved`
- `GET /calendar/earnings?from=&to=&symbol=` (el calendario económico queda fuera)
- `GET /news?category=&limit=&cursor=` y `GET /instruments/:symbol/news?limit=&cursor=`
- `GET /portfolio?currency=USD|MXN`, `GET /portfolio/history` y CRUD de `/portfolio/transactions`
- CRUD de `/alerts`, con `POST /alerts/preview` para saber si la condición ya se cumple antes de guardar
- `GET /notifications`, `POST /notifications/read`
- `GET /favorites`, `PUT` y `DELETE /favorites/:symbol`, `PUT /favorites/order`
- Con cuentas (Fase 5B): `POST /auth/register|login|refresh|logout`, `GET /me`, CRUD de `/watchlists` y `/chart-layouts`
- **WebSocket** (Socket.IO, namespace `/realtime`, mismo puerto que la API):
  - El cliente envía `subscribe` / `unsubscribe` con `{ symbols: [] }` (hasta 50 por mensaje y 50 por conexión) y puede pasar un callback de acuse, que recibe `{ symbols }` o `{ message }`.
  - Al suscribirse recibe al instante la última cotización de cada símbolo (estado inicial, leído de Redis) y, después, un evento `quote` cada vez que el worker publica una.
  - Todos los clientes reciben un evento `notification` cuando se dispara una alerta.
  - Las entradas inválidas emiten `error`.
  - Solo se aceptan conexiones del origen de la web (`CORS_ORIGIN`).
- **Redis por índices**: 0 desarrollo, 1 tests del worker, 2 tests de la API. Claves `quote:<símbolo>` (JSON de `Quote`, 48 h), `worker:heartbeat` y canales pub/sub `quotes`, `notifications`, `favorites`, `tracking`, `fundamentals-request` y `news-request`. El pub/sub de Redis no distingue índices, así que fuera del 0 cada canal lleva un sufijo (`quotes:db1`): los tests no se mezclan con la app abierta.

### 3.5 Jobs del worker
| Job | Frecuencia |
|---|---|
| Sincronizar el catálogo de instrumentos | Diario |
| Cotizaciones → Redis + pub/sub | Cada N segundos en horario de mercado |
| Cierre de velas intradía y velas diarias (EOD) | Continuo / al cierre |
| Carga del histórico de velas al dar de alta un símbolo | Bajo demanda |
| Fundamentales, ratios y perfil | Semanal y tras cada reporte |
| Calendario de resultados | Cada hora (de 21 días atrás a 91 adelante), y al arrancar si tiene más de una hora |
| Noticias generales | Cada 10 minutos, y al arrancar si las guardadas tienen más de 10 minutos |
| Noticias de un valor | Bajo demanda, al abrir su ficha |
| Resumen técnico de símbolos populares (precalculado) | Cada minuto por temporalidad |
| Evaluación de alertas | Con cada actualización de cotización |

Todos los jobs respetan los límites de peticiones del proveedor, con reintentos y backoff.

**Presupuesto del plan gratuito de Twelve Data** (8 créditos/min, 800/día, medido el 2026-11-30):
- Cada símbolo de `/quote` o `/time_series` cuesta 1 crédito, aunque se pidan varios en una sola llamada.
- `/stocks`, `/etfs` y `/symbol_search` no consumen créditos.
- En consecuencia: el catálogo se sincroniza completo, pero solo se consultan cotizaciones y velas de una lista corta de símbolos seguidos (`TRACKED_SYMBOLS`), y el sondeo es configurable y respeta un tope diario.
- En desarrollo, el proveedor por defecto es el mock.
- Gasto estimado con la lista por defecto (13 símbolos de Twelve Data): **638 de 800 créditos por día de mercado**. Se reparte en cotizaciones cada 15 min con el mercado abierto más una pasada al cierre (489), velas de 1 min cada hora (136) y velas diarias (13). La carga inicial gasta 26 más, una sola vez. El worker registra la estimación al arrancar y avisa si no cabe.
- Alpha Vantage: unas 8 peticiones al día, una por ETF irlandés, a las 07:00 UTC.
- Medido en real el 2026-12-01: el catálogo completo tarda 7.5 s (19,754 instrumentos tras filtrar OTC) y la carga inicial de 21 símbolos, unos 139 s.

### 3.6 Requisitos no funcionales
- Español con formatos de moneda y número `es-MX`. Las horas se muestran en la zona horaria del equipo, y la de mercado se indica cuando importa.
- Diseño responsive, usable en el móvil.
- Rendimiento: consulta de velas en menos de 200 ms (p95) con caché; fichas de activo renderizadas en el servidor (SSR).
- Seguridad: validación de entradas, rate limiting, cabeceras con helmet, CORS restringido y secretos en variables de entorno.
- Observabilidad: logs estructurados (pino), `/health` y métricas básicas de los jobs.
- Aviso legal y del retraso de los datos en todas las páginas de cotizaciones.

---

## 4. Fases y subtareas

Pensado para ejecutarse con la habilidad **orquestar**: cada subtarea es un encargo al agente `programador`, con sus archivos y su criterio de terminado. ⇄ marca las subtareas que pueden ir en paralelo con la anterior.

**MVP = Fases 0 a 3, más F5.1 y F5.2.**

### Fase 0 — Cimientos
| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F0.1 | Monorepo: pnpm, Turborepo, tsconfig base, ESLint y Prettier | `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json` | `pnpm install && pnpm lint` sin errores |
| F0.2 ⇄ | Docker Compose (TimescaleDB y Redis) + `.env.example` | `docker-compose.yml`, `.env.example` | `docker compose up` con ambos servicios sanos |
| F0.3 | Esqueleto de la API NestJS: config, Prisma y `/health` | `apps/api/**`, `prisma/schema.prisma` | `GET /health` → 200 con la BD conectada |
| F0.4 ⇄ | Esqueleto de la web Next.js: layout, navegación, tokens de diseño y modo oscuro | `apps/web/**` | Página de inicio carga; build sin errores |
| F0.5 ⇄ | Paquete `shared` con tipos base | `packages/shared/**` | Lo importan la web y la API |

### Fase 1 — Datos de mercado
| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F1.1 | Esquema y migraciones: instrumentos, velas (hypertables y agregados continuos) y cotizaciones | `prisma/**` | Las migraciones se aplican; existen las hypertables y los agregados |
| F1.2 ⇄ | `MarketDataProvider` + adaptador mock + adaptador del proveedor elegido | `packages/market-data/**` | Tests del adaptador mock en verde; el adaptador real responde con una API key de prueba |
| F1.3 | Worker: catálogo, histórico de velas, EOD y sondeo de cotizaciones hacia Redis | `apps/worker/**` | Con el mock, las tablas y Redis se llenan |
| F1.4 | Endpoints de búsqueda, instrumento, cotización y velas | `apps/api/src/instruments/**` | Tests e2e en verde |
| F1.5 | Gateway WebSocket de cotizaciones | `apps/api/src/realtime/**` | Un cliente de prueba recibe actualizaciones de los símbolos suscritos |

### Fase 2 — Interfaz principal y gráfico
| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
Decisiones (2026-12-01):
- **URLs**: las fichas van en `/instrumento/<slug>`, con `/` → `_` (`EUR/USD` → `EUR_USD`; `_` no existe en ningún símbolo). La ficha tiene tres pestañas como rutas: resumen, `/grafico` y `/historicos`.
- **Datos**: solo los símbolos seguidos tienen cotización y velas (plan gratuito). La ficha de un instrumento no seguido muestra sus datos básicos y un aviso. "Seguir" desde la web llegó con los favoritos (Fase 3B).
- **Portada**: endpoint `GET /api/v1/markets/overview`, con secciones de seguidos y los que más suben, más bajan y más se negocian (entre los seguidos). Los índices se muestran vía su ETF.
- **Gráfico en vivo**: cada cotización actualiza la última vela; cada 60 s se piden de nuevo las últimas velas para abrir las siguientes. Así no hay que replicar en el cliente la alineación de sesión.

| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F2.0a | Contratos compartidos: slugs, `MarketOverview`, `InstrumentDetail.tracked`/`stats` | `packages/shared/**` | Tipos con tests |
| F2.0b | API: `GET /markets/overview` y detalle con `tracked` y `stats` (52 semanas, volumen medio) | `apps/api/**` | Tests unitarios y de integración |
| F2.W ⇄ | Base de la web: dependencias, cliente de la API, hook de tiempo real, formateadores es-MX y componentes comunes (cambio %, sparkline, tarjetas, tablas) | `apps/web/src/lib/**`, `apps/web/src/components/ui/**` | Tests y uso documentado |
| F2.1 | Buscador global con autocompletado en la cabecera | `apps/web/src/components/search/**`, cabecera | Encuentra por símbolo y por nombre; navegable con el teclado |
| F2.2 ⇄ | Portada de mercados | `apps/web/src/app/page.tsx`, `apps/web/src/components/markets/**` | Secciones y movers que se actualizan en vivo |
| F2.4 ⇄ | Componente `PriceChart` (Lightweight Charts) con tipos, intervalos, rangos, volumen y crosshair | `apps/web/src/components/chart/**` | Cambia de tipo, intervalo y rango; la última vela avanza en vivo |
| F2.3 | Ficha de instrumento: cabecera en vivo, resumen y gráfico (SSR); lista `/acciones` | `apps/web/src/app/instrumento/[slug]/**`, `apps/web/src/app/acciones/**` | Renderiza en el servidor; el precio se actualiza por WebSocket |
| F2.5 | Pestaña Datos históricos + CSV | `apps/web/src/app/instrumento/[slug]/historicos/**` | La tabla filtra por fechas; el CSV se descarga (uso local) |

### Fase 3 — Análisis técnico
| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F3.1 | Paquete `indicators`: SMA, EMA, WMA, RSI, MACD, Bollinger, Estocástico, StochRSI, ATR, ADX, CCI, Williams %R, ROC, OBV, VWAP, Ultimate Oscillator, Bull/Bear Power y los 5 tipos de pivotes | `packages/indicators/**` | Tests contra valores de referencia conocidos en verde |
| F3.2 | Indicadores en el gráfico (superpuestos y en panel), configurables | `apps/web/src/components/chart/**` | Se añaden y quitan indicadores; los parámetros son editables |
| F3.3 ⇄ | Motor de señales técnicas + endpoints `/technical` y `/technical/summary`, con caché (se calcula bajo demanda en la API, no en el worker) | `apps/api/src/technical/**`, contratos en `packages/shared` | Devuelve las señales por temporalidad; tests de las reglas |
| F3.4 | Pestaña Análisis técnico (velocímetro, medias móviles, osciladores y pivotes) | `apps/web/src/app/instrumento/[slug]/tecnico/**` | Coincide con la respuesta del endpoint en todas las temporalidades |
| F3.5 | Comparar símbolos en el gráfico (% de cambio) | `apps/web/src/components/chart/**` | Superpone 2 o más símbolos normalizados |

**Referencia de los indicadores**: valores reales de Twelve Data para AAPL diario (500 sesiones hasta el 2026-11-27, 18 indicadores), capturados el 2026-12-01. Ante una diferencia de convención, se sigue la de Twelve Data.

**Reglas de las señales técnicas** (decididas el 2026-12-01). "Sube" o "baja" compara el último valor con el anterior.
- **Temporalidades**: 5m, 15m, 30m, 1h, 4h, 1D, 1S y 1M. Los ETF irlandeses solo tienen 1D, 1S y 1M.
- **Datos**: se calcula con la última vela de cada temporalidad, incluida la provisional del día. Las medias que no tienen suficientes velas quedan "Sin datos" y no cuentan.
- **Medias móviles**: SMA y EMA de 5, 10, 20, 50, 100 y 200 periodos. Compra si el precio está por encima de la media, Venta si está por debajo, Neutral si son iguales.
- **Osciladores**:

| Indicador | Compra | Venta | Resto |
|---|---|---|---|
| RSI(14) | < 30 y sube | > 70 y baja | Neutral; nota "Sobrecompra" > 70 y "Sobreventa" < 30 |
| Estocástico(14,3,3) | %K < 20 y %K > %D | %K > 80 y %K < %D | Neutral |
| StochRSI(14,14,3,3) | K < 20 y K > D | K > 80 y K < D | Neutral |
| MACD(12,26,9) | MACD > señal | MACD < señal | Neutral |
| ADX(14) | ADX > 20 y +DI > −DI | ADX > 20 y −DI > +DI | Neutral (sin tendencia) |
| Williams %R(14) | < −80 y sube | > −20 y baja | Neutral |
| CCI(14) | < −100 y sube | > 100 y baja | Neutral |
| ROC(10) | > 0 y sube | < 0 y baja | Neutral |
| Ultimate Oscillator(7,14,28) | > 70 | < 30 | Neutral |
| Bull/Bear Power(13) | bull + bear > 0 y sube | bull + bear < 0 y baja | Neutral |
| ATR(14) | — | — | Sin señal (no cuenta); nota "Volatilidad alta" si el ATR supera su media de 50 sesiones y "baja" si no |

- **Resumen**: puntuación = (compras − ventas) / señales válidas. ≥ 0,5 Compra fuerte; ≥ 0,1 Compra; ≤ −0,5 Venta fuerte; ≤ −0,1 Venta; el resto, Neutral. Se calcula por separado para medias móviles y osciladores, y en conjunto.
- **Pivotes** (clásico, Fibonacci, Camarilla, Woodie y DeMark): se calculan con la última vela CERRADA de la temporalidad (la penúltima, porque la última está en curso).

### Fase 3B — Favoritos (pedido por el usuario el 2026-12-01)
Marcar acciones y ETF como favoritos y verlos al principio de la portada.

**Decisiones**:
- **Sin cuentas de usuario**: el proyecto es local y de un solo usuario. Los favoritos se guardan en la BD sin usuario. Cuando llegue la autenticación (Fase 5B), pasarán a ser la lista "Favoritos" de cada usuario.
- **Qué se puede marcar**: acciones y ETF de EE.UU. del catálogo y los ETF irlandeses de la lista curada. Divisas y cripto no.
- **Un favorito se sigue solo**: los símbolos seguidos son `TRACKED_SYMBOLS` ∪ ETF irlandeses ∪ favoritos. Al marcar uno nuevo, el worker carga su historial (unos 2 créditos) y empieza a consultar su cotización. Al quitarlo, deja de seguirse salvo que esté en `TRACKED_SYMBOLS`; sus velas se conservan.
- **Presupuesto de créditos**: cada acción o ETF de EE.UU. seguido cuesta unos 35 créditos por día de mercado con los intervalos por defecto, y los 13 por defecto ya gastan 638 de 800. Por eso:
  - el worker ajusta el intervalo del sondeo de cotizaciones y del intradía según el número de seguidos, para que la estimación diaria no pase de `TWELVE_DATA_CREDITS_PER_DAY`. Con más favoritos, los precios se actualizan con menos frecuencia, y la portada lo indica ("cada N min");
  - hay un máximo de 30 favoritos;
  - los ETF irlandeses no gastan créditos de Twelve Data: van por Alpha Vantage, con 1 petición al día cada uno.
- **Actualización inmediata**: la API avisa al worker de cada cambio (Redis pub/sub `favorites`), así que un favorito nuevo tiene datos en segundos o minutos, sin reiniciar nada.

| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| FB.1 | Tabla `favorites` (instrumento, posición, fecha) + migración; contratos en shared | `prisma/**`, `packages/shared/**` | Migración aplicada sin deriva |
| FB.2 | API: `GET /favorites` (con cotización y sparkline), `PUT /favorites/:symbol`, `DELETE /favorites/:symbol` y reordenar; valida tipo y límite; publica el cambio | `apps/api/src/favorites/**` | Tests unitarios y de integración |
| FB.3 ⇄ | Worker: seguidos = TRACKED_SYMBOLS ∪ irlandeses ∪ favoritos; reacciona al aviso (carga inicial del nuevo); intervalo adaptativo según el presupuesto | `apps/worker/**` | El favorito nuevo tiene velas y cotización sin reiniciar; la estimación respeta el tope |
| FB.4 ⇄ | Web: botón estrella accesible en la cabecera de la ficha, en las filas de las tablas y en los resultados del buscador; sección "Mis favoritos" al principio de la portada (en vivo, con estado vacío que explica cómo añadirlos) y reordenación | `apps/web/src/components/favorites/**`, portada, ficha | Marcar y desmarcar se refleja al instante en la portada |

### Fase 4 — Fundamentales
**Fuentes** (decididas el 2026-12-04; el plan gratuito de Twelve Data no incluye fundamentales):
- **SEC EDGAR** (oficial, gratuita y sin clave): estados financieros anuales (10-K) y trimestrales (10-Q), BPA real, dividendo por acción, acciones en circulación y datos básicos de la empresa.
  - `data.sec.gov/api/xbrl/companyfacts/CIK##########.json`, `data.sec.gov/submissions/CIK##########.json` y `www.sec.gov/files/company_tickers.json` (ticker → CIK).
  - Exige identificarse en cada petición: variable `SEC_USER_AGENT` con nombre y correo de contacto, que pone el usuario. Como mucho 5 peticiones/s (la SEC permite 10).
- **Finnhub** (plan gratuito, 60/min, uso personal; variable `FINNHUB_API_KEY`): sector y perfil, métricas clave (beta…), próximas fechas de resultados con BPA estimado, sorpresas de los últimos 4 trimestres y recomendaciones de analistas. Es opcional: sin clave, esas partes salen como "no disponibles".
- Sin cubrir en ninguna fuente gratuita: historial de dividendos con fechas y estimaciones a futuro.

**Decisiones**:
- **Cualquier acción de EE.UU., no solo las seguidas**: la SEC no gasta cuota, así que los fundamentales se cargan bajo demanda la primera vez que se abre la ficha (en segundos) y se guardan en la BD. La API pide la carga al worker por Redis, como los favoritos.
- **Actualización**: a diario se comprueba si hay un informe nuevo de las acciones seguidas y favoritas (`submissions`); el resto, al abrir la ficha si los datos tienen más de 7 días.
- **Solo acciones**: los ETF, divisas y cripto no presentan estados financieros; no muestran estas pestañas.
- **Conceptos contables con alternativas**: cada partida normalizada tiene una lista ordenada de conceptos us-gaap (por ejemplo, ingresos: `RevenueFromContractWithCustomerExcludingAssessedTax`, `Revenues`, `SalesRevenueNet`…). Si ninguno existe, la partida queda vacía; nunca se inventa.
- **Trimestres**: los flujos de los 10-Q vienen acumulados en el año fiscal; el valor del trimestre se obtiene restando. El T4 = año completo (10-K) − T1 − T2 − T3. El balance se toma al cierre de cada periodo.
- **Ratios**: se calculan en la API con los estados (TTM = suma de los 4 últimos trimestres) y la última cotización: P/E, P/S, P/B, EV/EBITDA, márgenes, ROE, ROA, deuda/patrimonio, liquidez corriente, flujo de caja libre, rentabilidad y pago de dividendo, y crecimiento anual de ingresos y BPA.
- **Gráficos**: componentes SVG propios (barras y líneas) con los tokens de diseño, en lugar de ECharts, para no añadir una dependencia pesada.

| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F4.1 | Tablas `company_profiles`, `financial_statements`, `earnings_reports`, `analyst_recommendations` y `fundamentals_status`; contratos en shared | `prisma/**`, `packages/shared/**` | Migración sin deriva; tipos con tests |
| F4.2 | Paquete `fundamentals`: cliente de la SEC (con límite de velocidad y User-Agent obligatorio), normalización de conceptos y trimestres, cliente de Finnhub y cálculo de ratios (puro) | `packages/fundamentals/**` | Tests con datos reales de varias empresas |
| F4.3 ⇄ | Worker: carga bajo demanda, comprobación diaria de informes nuevos y resultados/recomendaciones de Finnhub | `apps/worker/**` | Una acción no seguida tiene fundamentales segundos después de pedirla |
| F4.4 ⇄ | API: `/fundamentals` (estado, perfil y ratios), `/financials`, `/earnings` y `/recommendations` | `apps/api/**` | Tests unitarios y de integración |
| F4.5 | Web: pestañas Finanzas, Ratios, Resultados y Perfil en la ficha de acciones | `apps/web/**` | Alterna anual/trimestral; los gráficos cuadran con las tablas |

### Fase 5 — Portafolio y alertas (sin cuentas de usuario)
Decidido con el usuario el 2026-12-07: primero lo útil para un uso local de una sola persona; la autenticación queda en la Fase 5B.

**Decisiones del portafolio**:
- **Un solo portafolio, sin usuario**. Cuando llegue la autenticación, se asociará a la cuenta.
- **La fuente de verdad son las operaciones**; las posiciones y ganancias se calculan siempre a partir de ellas, nunca se guardan. Tipos: compra, venta, dividendo (importe total recibido; la retención va en la comisión) y split (de N a M acciones).
- **Qué se puede registrar**: acciones, ETF (también irlandeses) y cripto. Máximo 30 posiciones abiertas.
- **Decimales exactos**: `Decimal` en la BD, texto en la API para lo que escribe el usuario y `decimal.js` en los cálculos. Nunca coma flotante para sumar dinero.
- **Costo promedio**: la comisión de compra suma al costo y la de venta resta del ingreso. El mismo día se aplica este orden, sin importar en cuál se capturen: splits, compras, ventas y dividendos.
- **Validación cronológica**: ninguna operación (al crear, editar o borrar) puede dejar una venta por encima de lo que se tenía en esa fecha. Sin fechas futuras.
- **Divisas**: cada posición se muestra en su divisa, y los totales en USD o MXN, a elección. El costo se convierte con el tipo de cambio de la fecha de la operación (cierre diario del par, o el que escriba el usuario) y el valor, con el actual. `GBX` son peniques: 1 GBP = 100 GBX. Si falta un tipo de cambio, el importe queda "sin dato" y se avisa; no se inventa.
- **Identidad que debe cumplirse siempre**: ganancia total = valor actual − capital neto aportado = no realizada + realizada + dividendos. El capital neto aportado son las compras menos las ventas y los dividendos netos.
- **Ganancia del día**: describe la sesión de la última cotización: valor al final de esa sesión + ventas − compras de la sesión − valor al cierre anterior. Así, lo comprado en la sesión no se apunta la subida previa a la compra, y una compra posterior a la cotización (típico de los ETF irlandeses, con un dato al día) no cuenta hasta la siguiente.
- **Histórico y splits**: las velas del proveedor vienen ajustadas por split, así que la serie diaria multiplica la cantidad de cada fecha por los splits posteriores.
- **Precios simulados**: con datos del mock, la página avisa de que las ganancias no son reales. `market-data:reset` no borra las operaciones ni las alertas.

**Decisiones de las alertas**:
- **Condiciones** (por encima o por debajo): precio, cambio % del día, RSI(14) diario y precio frente a su media de 20, 50, 100 o 200 sesiones. Para acciones, ETF, divisas y cripto. Máximo 50.
- **Se evalúan con cada cotización nueva**, en un solo punto del worker. Los indicadores diarios usan las velas guardadas más la cotización como vela en curso. La web dice cada cuánto se comprueban (unos 15 minutos o más; una vez al día los ETF irlandeses): un cruce que se deshace entre dos cotizaciones no se ve.
- **Se disparan al cruzar, una sola vez**; después se pueden reactivar. Si al crearla o reactivarla la condición ya se cumple, queda "en espera" hasta que deje de cumplirse, y la web lo explica antes de guardar. Si al crearla aún no había datos, su primera cotización decide lo mismo y nunca la dispara. Las de cambio % se rearman solas en la siguiente sesión.
- **Avisos**: campana en la cabecera con contador, en vivo por WebSocket, y notificación del navegador si se da permiso. El correo queda para más adelante. Un aviso disparado con precios simulados lo dice.

**Seguimiento automático** (amplía la regla de los favoritos):
- Seguidos = `TRACKED_SYMBOLS` ∪ ETF irlandeses ∪ favoritos ∪ posiciones abiertas ∪ instrumentos con alerta activa. Los intervalos se adaptan al presupuesto como hasta ahora.
- **Pares para convertir divisas, solo con vela diaria**: USD/MXN si hay alguna operación, EUR/USD y GBP/USD si hay operaciones en EUR o GBP/GBX. Cuestan 1 crédito al día; seguirlos 24 h costaría unos 121.
- **Posiciones cerradas**: no se siguen, pero se carga una vez su histórico diario para que el gráfico del portafolio no tenga huecos.
- La API avisa de los cambios por Redis (`tracking`); la BD es la fuente de verdad.

**Histórico diario sin huecos** (la app corre en una laptop que no siempre está encendida):
- Al arrancar, el worker recupera la sincronización diaria de las 22:15 UTC si se perdió: una sola pasada, aunque falten varios días, y sin repetirla en cada reinicio.
- Si la última vela diaria va más de 7 días atrasada, se pide el tramo completo en una petición y se comprueba si hubo un split. Tras 3 fallos seguidos, o uno definitivo, espera 24 h.
- Un valor que se empieza a seguir con la bolsa cerrada recibe enseguida la cotización del último cierre (1 crédito).
- Los ETF irlandeses se piden de uno en uno: si Alpha Vantage rechaza uno (a veces responde «Invalid API call» durante unos minutos), los demás conservan su precio. Al arrancar solo se piden los que no tienen cotización de hoy.
- Al pasar de datos simulados a reales, o al revés, el catálogo se vuelve a sincronizar en el primer arranque.
- Las velas de 1 minuto no se rellenan hacia atrás más allá de las 5,000 más recientes: costaría un crédito por tramo.

| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F5.1 | Tablas `transactions`, `alerts` y `notifications`; contratos en shared; GBP/USD en el catálogo simulado | `prisma/**`, `packages/shared/**`, `packages/market-data/src/mock/**` | Migración sin deriva; tipos con tests |
| F5.2 | Paquetes puros `portfolio` (posiciones, ganancias, serie diaria, distribución, validación) y `alerts` (valor observado y máquina de estados) | `packages/portfolio/**`, `packages/alerts/**` | Casos calculados a mano y pruebas de la identidad con operaciones aleatorias |
| F5.3 ⇄ | Worker: seguimiento ampliado, pares solo diarios, evaluador de alertas y avisos | `apps/worker/**` | Una alerta se dispara una sola vez, también con reinicios y cotizaciones repetidas |
| F5.4 ⇄ | API: `/portfolio`, `/portfolio/history`, `/portfolio/transactions`, `/alerts` y `/notifications`; evento en vivo | `apps/api/**` | Tests unitarios y de integración |
| F5.5 | Web: página Portafolio, formulario de operaciones, página Alertas, crear alerta y operación desde la ficha, campana | `apps/web/**` | Flujo completo en el navegador; los totales cuadran con las tablas |

**Probada con datos reales el 2026-12-07**: cierres de 12 acciones y ETF de EE.UU. iguales a los de Finnhub, totales del portafolio iguales a un cálculo independiente en USD y MXN, y alertas de BTC/USD disparadas una sola vez. La prueba destapó fallos que los datos simulados no mostraban, ya corregidos (catálogo simulado, ETF irlandeses sin precio y valores nuevos sin cotización de noche).

### Fase 5B — Cuentas de usuario (pendiente; solo hace falta si la app deja de ser local)
| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F5B.1 | Autenticación: registro, login, refresh y logout | `apps/api/src/auth/**`, `apps/web/src/app/(auth)/**` | Flujo e2e completo; rutas protegidas |
| F5B.2 | Watchlists (varias listas con nombre) con cotizaciones en vivo | `apps/api/src/watchlists/**`, `apps/web/src/app/watchlists/**` | CRUD completo; precios en vivo |
| F5B.3 ⇄ | Guardado de la configuración de gráficos | `apps/api/src/chart-layouts/**`, componente del gráfico | Al recargar se restaura el layout |

### Fase 6 — Descubrimiento
**Orden** (acordado el 2026-12-07): 6A noticias, 6B calendario de resultados, 6C filtro de acciones, y 6D mapa de calor y conversor de divisas. El calendario económico queda fuera porque no hay fuente gratuita.

#### 6A — Noticias
**Lo que da Finnhub** (medido con la clave del proyecto el 2026-12-07):
- `GET /news?category=`: `general` (100 noticias, unas 20 h), `crypto` (87, 4 días), `merger` (35, 5 días) y `forex` (1). A veces responde 200 con una lista vacía y a los pocos segundos vuelve a dar 100.
- `GET /company-news?symbol=&from=&to=`: las 250 más recientes del rango, como mucho. Funciona con acciones y ETF de EE.UU. (`BRK.B` con punto). Un símbolo desconocido devuelve una lista vacía y los de Londres, un 403.
- Una noticia conserva su ID y su URL aunque aparezca en varios valores. Los enlaces de empresa pasan por `finnhub.io`, que redirige al medio sin pedir clave.
- Los textos están en inglés. Algunos traen HTML o entidades, resúmenes de miles de caracteres o UTF-8 leído como Latin-1 (SeekingAlpha), que se repara. Los titulares de Reuters terminan en " - Reuters" y su resumen repite el titular.

**Decisiones**:
- **Solo titular, medio, hora, un resumen corto y el enlace al original**. Nunca el artículo completo. El texto se guarda ya limpio: sin HTML ni entidades, sin el sufijo del medio, con el resumen recortado a 280 caracteres y descartado si solo repite el titular.
- **Sin imágenes**: casi todas las generales traen la misma, y cargarlas avisaría a terceros de lo que se consulta.
- **Generales**: el worker pide las cuatro categorías cada 10 minutos. Al arrancar solo las pide si las guardadas son más viejas.
- **Por valor, bajo demanda**: al abrir la ficha, la API pide la carga si los datos tienen más de 15 minutos, y mientras sirve lo que hay. Mismo mecanismo que los fundamentales (la BD es la fuente de verdad; Redis solo avisa), con cola propia para no esperar a la SEC.
- **Qué noticias ve cada tipo**:
  - Acciones y ETF de EE.UU.: las suyas.
  - ETF irlandeses: las de un ETF de EE.UU. con el mismo índice o uno parecido, y la ficha lo dice. CSPX, VUAA y VUSA → SPY; EQQQ y CNDX → QQQ; IWDA → URTH; VWRA → VT; EXUS.DE → EFA (índice parecido).
  - Cripto: la categoría de cripto. Divisas: las de divisas y las generales. El resto: las generales.
- **`general` se llama «Generales» en la web**, no «Mercados»: Reuters mezcla ahí economía, política y sucesos con la misma etiqueta.
- **Una lista vacía no se cree a la primera**: se vuelve a preguntar una vez. Nunca borra lo guardado.
- **Un solo cliente de Finnhub en el worker**, compartido con los fundamentales, para respetar el límite conjunto (50 de las 60 peticiones por minuto). Sin `FINNHUB_API_KEY`, la web lo explica en lugar de quedarse cargando.
- **Retención**: 30 días.

| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F6A.1 | Tablas `news_articles`, `news_instruments`, `news_feeds` y `news_status`; contratos en shared | `prisma/**`, `packages/shared/**` | Migración sin deriva; tipos con tests |
| F6A.2 ⇄ | Cliente: `getMarketNews` y `getCompanyNews`, con limpieza del texto | `packages/fundamentals/**` | Tests con respuestas de la misma forma que las reales |
| F6A.3 ⇄ | Worker: generales cada 10 min, carga bajo demanda y limpieza | `apps/worker/**` | Reiniciar no repite peticiones; una ficha nueva tiene noticias en segundos |
| F6A.4 ⇄ | API: `GET /news` y `GET /instruments/:symbol/news` | `apps/api/**` | Paginación sin saltos ni repetidos |
| F6A.5 | Web: página Noticias, pestaña en la ficha y titulares en la portada y el Resumen | `apps/web/**` | Siempre con medio, hora y enlace al original |

#### 6B — Calendario de resultados (hecho el 2026-12-09)
**Lo que da Finnhub** (`/calendar/earnings?from=&to=`, medido el 2026-12-09):
- Solo EE.UU. (la opción internacional es de pago). Datos desde un mes atrás hasta varios meses adelante.
- Como mucho 1,500 filas por consulta. Si hay más, se queda con las de fecha más lejana. En temporada alta hubo 1,208 en una semana y 414 en un día.
- Campos: `symbol`, `date` (día de Nueva York), `hour` (`bmo` antes de la apertura, `amc` tras el cierre, `dmh` durante la sesión, o vacío: el 60 %), `quarter` y `year` fiscales, BPA e ingresos estimados y reales, en la moneda en que informa cada empresa: casi siempre dólares, pero las extranjeras (ADR) pueden usar la suya. Las chinas informan en yuanes: Alibaba, 275,000 millones por trimestre.
- Los datos reales llegan en pocas horas: a las 17:18 UTC ya estaban todos los de esa mañana.
- Hay duplicados (misma empresa y día, a veces con otro año fiscal) y empresas pequeñas sin estimaciones. Unas tres de cada cuatro están en el catálogo.

**Decisiones**:
- **Tabla propia** `earnings_calendar`, con clave (símbolo, día) y separada de `earnings_reports`: la carga de fundamentales reescribe esa tabla por empresa y no tiene la hora.
- **Descarga cada hora** de la ventana de 21 días atrás a 91 adelante, partida en trozos que no lleguen al tope (si un trozo llega a 1,500, se parte en dos). Cada trozo descargado sustituye a lo guardado en sus fechas, así que los cambios de fecha no dejan fantasmas. Un trozo vacío que antes tenía datos se pregunta otra vez y, si sigue vacío, no borra nada.
- **Retención**: 90 días hacia atrás.
- **Duplicados**: por (símbolo, día) se queda la fila con más datos y, a igualdad, la de periodo fiscal más reciente.
- **Mis valores** = favoritos y posiciones abiertas. La API marca cada fila; el filtro está en la web.
- **Web**: una semana por página, agrupada por día y por momento de la sesión, con las empresas más grandes primero (por ingresos estimados). Las fechas se muestran tal cual: son días de calendario, no instantes. Las empresas sin estimaciones se ocultan por defecto.
- **Moneda**: el calendario no indica moneda. La web marca las ADR (por el nombre del catálogo) y lo explica en una nota. El orden por ingresos estimados puede adelantar algo a las ADR chinas.
- **Ficha de una acción**: fila «Próximos resultados» en los datos clave, con la primera presentación que aún no tenga cifras reales.
- **Semanas sin datos**: la web distingue entre lo que ya no se guarda (más de 90 días), lo que nunca se descargó y lo que aún no existe.

**Prueba con datos reales (2026-12-09)**: 4,590 presentaciones del 18 nov al 10 mar en 9 peticiones. El trozo más cargado tuvo 1,037 filas, así que no hizo falta partir ninguno. Al reiniciar no se repite la descarga. La API responde en 5–30 ms.

| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F6B.1 | Tablas `earnings_calendar` y `earnings_calendar_sync`; contratos en shared | `prisma/**`, `packages/shared/**` | Migración sin deriva; tipos con tests |
| F6B.2 ⇄ | Cliente: `getEarningsCalendar` con limpieza, duplicados y aviso de tope | `packages/fundamentals/**` | Tests con respuestas de la misma forma que las reales |
| F6B.3 ⇄ | Worker: descarga cada hora con trozos adaptativos | `apps/worker/**` | Un reinicio no repite peticiones; los cambios de fecha no dejan fantasmas |
| F6B.4 ⇄ | API: `GET /calendar/earnings` | `apps/api/**` | Marca mis valores; une con el catálogo |
| F6B.5 | Web: página Calendario y «Próximos resultados» en la ficha | `apps/web/**` | Semana navegable, sin desplazar días por la zona horaria |

#### 6C — Filtro de acciones
**Punto de partida (2026-12-09)**: hay precios de 25 valores (acciones, ETF, divisas y bitcoin) y fundamentales de 14 acciones. No hay nada precalculado: ratios, RSI, medias y máximos de 52 semanas se calculan al pedir, valor a valor. El sector del catálogo es un resto de los datos simulados; la industria fiable es la de Finnhub (`company_profiles.industry`).

**Decisiones**:
- **Universo**: acciones y ETF activos con cotización o con perfil. Sin divisas ni cripto. Crece solo con cada favorito, posición, alerta o ficha abierta.
- **Cálculo en la API al pedir**, por lotes (una consulta por tipo de dato, nunca una por valor) y con caché de 60 s. Sin tabla precalculada ni trabajo en el worker: con decenas o cientos de valores sobra. Si algún día se amplía a todo el mercado, se añadiría una tabla que el worker rellene, con el mismo contrato.
- **Datos por valor**:
  - cotización: precio, cambio % del día, volumen y hora del dato;
  - perfil y estados: capitalización, P/E, rendimiento por dividendo e industria, con las mismas funciones que la pestaña Ratios;
  - velas diarias, con la vela de hoy provisional como en la ficha: RSI 14 con 300 velas, precio frente a las medias de 50 y 200 sesiones, distancia al máximo de 52 semanas, rendimiento a 1 mes, 3 meses y 1 año, y minigráfico de 30 sesiones.
- **Filtros**:
  - tipo (acción o ETF), bolsa e industria;
  - rangos de capitalización, P/E, rendimiento por dividendo, cambio %, RSI, volumen y rendimiento a 1 mes, 3 meses y 1 año;
  - precio por encima o por debajo de las medias de 50 y 200;
  - «Mis valores».
  Un valor sin el dato de un filtro activo queda fuera, y la web dice cuántos.
- **Monedas**: no hay filtro de precio, porque los ETF irlandeses cotizan en USD, GBP, GBX o EUR. La capitalización (solo acciones de EE.UU.) va en USD.
- **Columnas por vistas**: Resumen, Fundamentales, Técnico y Rendimiento, como pestañas. Se ordena por cualquier columna; los vacíos van siempre al final.
- **Estado en la URL** (`/screener?...`). La API recibe los mismos parámetros, con un solo analizador en shared para la web y la API.
- **Filtros guardados**: tabla `saved_screens` con nombre único y los parámetros; como mucho 20.
- **Precios viejos**: si el dato de un valor es de una sesión anterior a la más reciente de la tabla, se marca.

| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F6C.1 | Contratos y analizador de filtros en shared; tabla `saved_screens` | `packages/shared/**`, `prisma/**` | Analizador con tests; migración sin deriva |
| F6C.2 ⇄ | API: `GET /screener` por lotes y CRUD de `/screener/saved` | `apps/api/**` | Combina filtros; menos de 500 ms con 300 valores de prueba |
| F6C.3 ⇄ | Web: página Filtro de acciones con vistas, orden y filtros guardados | `apps/web/**` | Estado en la URL; bien a 360 px |

**Hecho (2026-12-09)**:
- La API responde en unos 120–235 ms con 311 valores de prueba sin caché, y en 3–5 ms con caché.
- Probado en el navegador con datos reales (28 valores): filtros, atajos, vistas, orden, filtros guardados y 360 px.
- Cambios de contrato surgidos al revisar:
  - la distancia al máximo de 52 semanas también es rango (`maximo`, de −100 a 0; el atajo «Cerca de máximos» usa `maximo_min=-5`);
  - la fila trae `dailyOnly`, con el mismo criterio que la ficha;
  - el tope de 20 filtros guardados responde 422 y el nombre repetido 409.
- «Mis valores» (favoritos y posiciones abiertas) es ahora un proveedor común de la API (`MySymbolsService`), que usan el calendario y el filtro.
- **Aviso de worker apagado**:
  - `GET /health` añade `worker` (`up`, `down` o `unknown`), leído del latido `worker:heartbeat` (máximo 120 s), sin afectar al `status` global;
  - la web lo consulta cada 10 s, con la pestaña visible;
  - con el worker apagado, los favoritos sin datos dicen «Sin datos: worker apagado», la ficha lo explica y el pie avisa.
- **Arranque del worker**: si falta en la BD un ETF irlandés de la lista, lo crea desde la lista local y solo pide ese a Alpha Vantage (con `live` y clave).

#### 6D
| ID | Subtarea | Archivos | Terminado cuando |
|---|---|---|---|
| F6D | Mapa de calor y conversor de divisas | `apps/web/src/app/herramientas/**` | El mapa se colorea por cambio %; el conversor indica la hora del tipo de cambio |

### Fase 7 — Calidad y despliegue
| ID | Subtarea | Terminado cuando |
|---|---|---|
| F7.1 | Tests e2e con Playwright de los flujos clave | Búsqueda → ficha → gráfico → watchlist en verde |
| F7.2 | Revisión de seguridad (rate limiting, cabeceras, validación, autenticación) | Sin hallazgos críticos |
| F7.3 | SEO y rendimiento (metadatos, sitemap, Lighthouse) | Lighthouse ≥ 90 en las fichas de activo |
| F7.4 | Dockerfiles, CI en GitHub Actions y despliegue | El pipeline compila, prueba y despliega |

---

## 5. Decisiones

**Tomadas**
| # | Decisión | Resultado |
|---|---|---|
| D1 | Proveedor de datos principal | Twelve Data (clave Basic gratuita en desarrollo), detrás de la interfaz `MarketDataProvider` |
| D2 | Mercados del MVP | Solo EE.UU. (acciones y ETF), más forex y cripto. Sin Bolsa Mexicana |
| D3 | Tiempo real o diferido | Tiempo real de EE.UU. en desarrollo (Basic lo incluye); en producción, lo que permita el plan de empresa contratado |

**Pendientes**
| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| D4 | Librería del gráfico | Lightweight Charts / TradingView Advanced Charts | Lightweight Charts; reevaluar cuando se quieran herramientas de dibujo |
| D5 | Hosting | VPS con Docker / Vercel (web) + Railway o Fly (API, worker y BD) | Se decide en la Fase 7 |
| D6 | Plan de datos para producción | Twelve Data Venture u otro proveedor con licencia de visualización pública | Decidir antes de publicar (Fase 7) |

## 6. Riesgos
- **Costo y licencia de los datos**: es el riesgo principal. El plan gratuito no permite uso comercial, y mostrar datos al público exige un plan de empresa. Mitigación: interfaz de proveedor intercambiable y contratar la licencia antes de publicar (D6).
- **Límite del plan gratuito** (8 peticiones/min): en desarrollo, usar el mock por defecto y la clave real solo con un puñado de símbolos.
- **Límites de peticiones**: mitigación con caché en Redis, precálculo en el worker y backoff.
- **Precisión de los indicadores**: mitigación con tests contra valores de referencia en F3.1.
