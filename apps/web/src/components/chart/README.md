# Gráfico de precios (`@/components/chart`)

`PriceChart` dibuja el gráfico de un instrumento con TradingView Lightweight Charts v5: velas, barras,
línea, área y Heikin-Ashi; intervalos de 1 minuto a 1 mes; rangos rápidos; volumen en un panel
inferior; leyenda del crosshair; y la última vela en vivo por WebSocket.

```tsx
import { PriceChart } from '@/components/chart';

<Card padding="sm">
  <PriceChart
    symbol={instrument.symbol}
    intraday={instrument.intraday}
    tracked={instrument.tracked}
    currency={instrument.currency}
    type={instrument.type}
    height={520}
  />
</Card>;
```

- Es de cliente: en el servidor solo pinta los controles y el marcador de carga. El fondo es
  transparente (ponlo en un `Card` si lo quieres con borde) y ocupa el ancho de su contenedor.
- `compact` (pestaña de resumen): solo los rangos 1D, 1M, 1A y 5A, sin selector de tipo ni de
  intervalo ni indicadores; el tipo por defecto es área y no guarda el intervalo en las preferencias.
- `defaultRange` (por defecto `1A`) es el rango con el que se abre.
- `tracked={false}`: explica que no hay datos y no crea el gráfico, ni pide velas, ni se suscribe.
- `intraday={false}`: los intervalos de minutos y horas quedan deshabilitados con una nota visible.

## Rangos rápidos

Cada rango fija un intervalo y un `from` (las peticiones llevan `limit=5000`; la API devuelve las
ÚLTIMAS velas del rango). Con velas diarias o más largas, el `from` se redondea a las 00:00 UTC.

| Rango | Intervalo | Sin intradía | `from`                              |
| ----- | --------- | ------------ | ----------------------------------- |
| 1D    | 5m        | 1D           | ahora - 1 día (4 días sin intradía) |
| 5D    | 15m       | 1D           | ahora - 5 días (8 sin intradía)     |
| 1M    | 1h        | 1D           | ahora - 30 días                     |
| 3M    | 1D        | 1D           | ahora - 91 días                     |
| 6M    | 1D        | 1D           | ahora - 182 días                    |
| YTD   | 1D        | 1D           | 1 de enero (UTC) del año en curso   |
| 1A    | 1D        | 1D           | ahora - 365 días                    |
| 5A    | 1S        | 1S           | ahora - 1826 días                   |
| Máx   | 1M        | 1M           | sin `from`: todo el histórico       |

- Con velas diarias, 1D y 5D retroceden más (4 y 8 días): una sola vela no dibuja un gráfico.
- Si un rango intradía no tiene velas (1D en fin de semana o festivo), se piden las últimas de una
  sesión (80 de 5m, 140 de 15m o 160 de 1h).
- **Elegir un intervalo a mano** mantiene el rango si el rango se parte en entre 10 y 5000 velas
  (contando 24 h al día); si no, se piden las últimas 500 velas y ningún rango queda marcado.
- Al abrir, se aplica el último intervalo guardado con la misma regla.

## Indicadores técnicos

El botón **Indicadores** de la barra (solo en el gráfico completo) abre un menú (`role="menu"`: flechas,
Inicio/Fin, Escape y Tab) para añadir indicadores calculados con `@invertir/indicators`. Se pueden
tener varios del mismo tipo (SMA 20 y SMA 50), hasta **8 sobre el precio** y **4 en panel propio**
(al llegar al máximo, el menú lo dice y deshabilita las opciones del grupo).

| Grupo           | Indicadores (parámetros por defecto)                                                                                                                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sobre el precio | SMA, EMA y WMA (20), Bollinger (20, 2), VWAP (por sesión; solo intradía) y Parabolic SAR (0,02 y 0,2)                                                                                                                                                                                                  |
| Panel propio    | RSI (14; líneas 30 y 70), MACD (12, 26, 9; histograma coloreado), Estocástico (14, 3, 3; 20 y 80), StochRSI (14, 14, 3, 3; 20 y 80), ATR (14), ADX (14, con +DI y -DI), CCI (14; ±100), Williams %R (14; -20 y -80), ROC (10; 0), OBV, Ultimate Oscillator (7, 14, 28; 30 y 70) y Bull/Bear Power (13) |

Cada indicador activo es un **chip** bajo la leyenda: color, nombre con parámetros ("SMA 20"), el valor
de cada línea bajo el cursor (o el último) y los botones de editar (un diálogo con validación y
rangos razonables) y quitar. Los colores salen de una paleta de 12 (`lib/colors`, clara y oscura) y
cada indicador conserva el suyo aunque se quiten otros. Cada panel de indicador alarga el gráfico
120 px (`PANEL_HEIGHT`): el precio mantiene su altura.

- **Heikin-Ashi**: los indicadores se calculan SIEMPRE con las velas reales, nunca con las HA, aunque
  el gráfico dibuje velas HA. Así coinciden con los de cualquier otra plataforma.
- **Calentamiento**: con indicadores activos se piden velas EXTRA antes del rango visible (la
  primera posición válida del indicador más lo que tarda en converger, si es recursivo, más un
  margen; redondeado a un escalón: 60, 150, 350, 800, 2000 o 5000 velas, con el máximo de la API).
  El gráfico enseña solo el rango pedido, y las velas de calentamiento quedan a un desplazamiento a
  la izquierda. Un indicador de un escalón mayor al ya pedido vuelve a pedir las velas; quitar uno
  no baja el escalón (no se recarga). Los valores sin dato (`null`) son huecos, nunca ceros.
- **En vivo**: cada cotización y cada refresco de 60 s recalculan los indicadores y envían a su serie
  solo la vela que cambió (`update`).
- **Persistencia**: los indicadores y sus parámetros van en `localStorage` junto al tipo y el
  intervalo, y son los mismos para todos los símbolos. Al leer se valida el esquema: lo corrupto o
  fuera de rango se descarta.
- **VWAP**: solo con velas intradía; con diario o más largo el menú lo deshabilita y explica por
  qué, y uno ya guardado queda inactivo ("solo intradía") hasta volver a un intervalo intradía.

## Comparar símbolos

El botón **Comparar** (solo en el gráfico completo) abre un diálogo con el buscador de instrumentos
(`SearchBox` con la prop `onSelect`, que entrega el resultado en lugar de navegar). Se comparan hasta
**3 símbolos** con el principal.

- **Estado en la URL**: `?comparar=MSFT,SPY` (los pares con `_`: `EUR_USD`). Se escribe con
  `history.replaceState` (sin recargar) y se lee con `useSyncExternalStore`; el servidor pasa el
  valor a `initialCompare` para hidratar sin diferencias. Los símbolos inválidos, repetidos, el
  principal y los que pasan de 3 se ignoran.
- **Modo comparación**: el gráfico pasa a líneas y TODAS las series se muestran como % de cambio
  desde el cierre de su primera vela visible, con el eje en % y la línea base en 0 %. Cada símbolo usa
  sus propias velas, con la misma petición que el principal (mismo intervalo, rango y calentamiento),
  aunque tengan horarios distintos: el eje de tiempo es la unión de todos. Quitar el último comparado
  devuelve el tipo de gráfico elegido antes.
- **Chips**: color de la serie, nombre y % bajo el cursor (o el último), y botón de quitar. Un
  comparado sin intradía con un intervalo intradía no se pinta ("Solo velas diarias"); uno sin
  seguimiento dice "Sin datos"; un fallo es "No se pudo cargar" (por símbolo, sin tumbar el gráfico).
- **Indicadores**: los superpuestos al precio se ocultan ("Oculto al comparar"); los de panel siguen
  sobre el símbolo principal.
- **En vivo**: cada comparado se actualiza con sus cotizaciones (`useLiveQuotes`), fundidas con su
  última vela como en el principal.

## Recarga sin parpadeo

Al volver a pedir velas (subir de escalón de calentamiento, cambiar de rango o de intervalo,
reintentar) el gráfico conserva los datos que ya tiene y muestra un indicador discreto
("Actualizando…"); el `Skeleton` es solo para la primera carga. Mientras tanto no se aplican
cotizaciones ni refrescos de la selección anterior. Si se vuelve a pedir la MISMA selección con más
velas (calentamiento), se conserva el zoom y el desplazamiento si el rango que se veía sigue dentro de
los datos nuevos; si cambió el rango o el intervalo, se encuadra el rango pedido.

## Zona horaria

Lightweight Charts pinta los `time` numéricos como UTC. En los intervalos intradía cada vela se
desplaza con el desfase de la zona del navegador EN SU INSTANTE (`Intl.DateTimeFormat`, con caché por
ventanas de 15 minutos), así que se respeta el horario de verano: 9:30 ET se ve como 8:30 en Ciudad
de México. Las velas de 1D, 1S y 1M son fechas (00:00 UTC) y no se desplazan. La leyenda muestra la
hora real con su zona (`1 dic 2026, 08:30 GMT-6`). Al retrasar el reloj una hora (fin del horario de
verano) en instrumentos que cotizan de noche, la hora repetida se muestra una sola vez.

## En vivo

- Cada cotización de `useLiveQuote(symbol)` se funde con la ÚLTIMA vela (`mergeQuote`): cierre =
  precio, y máximo/mínimo si los supera. Se ignora si la cotización es anterior a la vela o ya es de
  la siguiente (es decir, no se "abre" una vela en el cliente: llega con la petición periódica).
- Cada 60 s se piden las últimas 3 velas (sin `from`) y se aplican con `update`.
- Las velas diarias, semanales y mensuales de la API solo incluyen sesiones cerradas, así que durante
  la sesión una cotización de hoy no toca la vela diaria de ayer.

## Estructura

- `price-chart.tsx`: orquesta el estado, las peticiones (con `AbortController`: gana la última), el
  tema (`next-themes`) y las preferencias.
- `chart-controller.ts`: envuelve el gráfico de la librería (series, panel de volumen, datos y
  actualizaciones). Es el único módulo que toca `lightweight-charts`.
- `indicator-layer.ts`: las series de los indicadores (superpuestas o en paneles), su cálculo y su
  actualización en vivo. Lo usa el controlador.
- `chart-controls.tsx`, `chart-legend.tsx`, `use-chart-preferences.ts`: interfaz y `localStorage`.
- `indicator-menu.tsx`, `indicator-legend.tsx` y `indicator-editor.tsx`: el menú, los chips y el
  diálogo de edición. `compare-menu.tsx`, `compare-legend.tsx` y `use-compare-param.ts`: la comparación.
- `lib/`: lógica pura y probada (`heikin-ashi`, `ranges`, `time-zone`, `merge`, `volume`, `legend`,
  `colors`, `preferences`, `axis-format`, `summary`, `price-format`) y `lib/compare.ts`, `lib/compare-load.ts` y `lib/indicators/` (`types`,
  `definitions`, `config`, `compute`, `series-data` y `warmup`).
- `lightweight-charts-mock.ts`: doble de la librería para los tests (jsdom no tiene canvas). Se usa
  con `vi.mock('lightweight-charts', async () => (await import('./lightweight-charts-mock')).mock)`.
