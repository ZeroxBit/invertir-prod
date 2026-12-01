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
  intervalo; el tipo por defecto es área y no guarda el intervalo en las preferencias.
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
- `chart-controls.tsx`, `chart-legend.tsx`, `use-chart-preferences.ts`: interfaz y `localStorage`.
- `lib/`: lógica pura y probada (`heikin-ashi`, `ranges`, `time-zone`, `merge`, `volume`, `legend`,
  `colors`, `preferences`, `axis-format`, `summary`).
- `lightweight-charts-mock.ts`: doble de la librería para los tests (jsdom no tiene canvas). Se usa
  con `vi.mock('lightweight-charts', async () => (await import('./lightweight-charts-mock')).mock)`.
