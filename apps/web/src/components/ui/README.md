# Componentes de interfaz (`@/components/ui`)

Primitivas comunes de la web, coherentes con los tokens de `src/app/globals.css`
(`bg-surface`, `text-muted-foreground`, `text-positive`, `text-negative`, `border`…). Se importan
desde el índice:

```tsx
import { Card, PriceChange, Section, Sparkline, Table, Tabs } from '@/components/ui';
```

Salvo `Tabs`, `FlashOnChange`, `Modal` y `ConfirmDialog`, que son componentes de cliente
(`'use client'`), todos sirven en componentes de servidor. Los ejemplos usan los formateadores de `@/lib/format`.

## Cifras

- Las cifras (precio, cambio, volumen) llevan la clase `tabular` (dígitos de ancho fijo) y se
  alinean a la derecha en las tablas.
- Verde (`positive`) = sube, rojo (`negative`) = baja, gris (`muted-foreground`) = sin cambios. El
  color nunca va solo: lleva flecha, signo y texto para lectores de pantalla.

## `PriceChange`

Cambio absoluto y porcentaje con color, flecha y texto accesible ("Sube:" / "Baja:" / "Sin
cambios:").

```tsx
<PriceChange change={quote.change} changePercent={quote.changePercent} />
<PriceChange changePercent={quote.changePercent} show="percent" />          {/* solo el % */}
<PriceChange change={q.change} changePercent={q.changePercent} price={q.price} type="forex" />
```

- `price` y `type`/`symbol` dan los decimales del cambio (un cambio de EUR/USD necesita 5).
- `show`: `'both'` (por defecto), `'change'` o `'percent'`. `arrow={false}` quita la flecha.
- Sin datos (`null`) muestra `—`.

## `Sparkline`

Minigráfica SVG que se adapta al contenedor. Se colorea por tendencia (último valor frente al
primero) y su resumen para lectores de pantalla se genera solo.

```tsx
<Sparkline values={item.sparkline} className="h-8 w-24" />
<Sparkline values={item.sparkline} className="h-10 w-full" area trend="up" />
```

- El tamaño lo das tú con clases (`h-8 w-24`); sin tamaño el SVG ocupa todo el contenedor.
- `trend` fuerza el color (`'up' | 'down' | 'flat'`), `area` rellena bajo la línea y `summary`
  sustituye el texto accesible.
- Con menos de 2 puntos dibuja una línea discontinua.

## `Card` y `Section`

```tsx
<Section id="movers" title="Los que más suben" action={<Link href="/acciones">Ver todo</Link>}>
  <Card padding="none">
    <Table caption="Los que más suben">…</Table>
  </Card>
</Section>
```

- `Card`: superficie con borde. `padding`: `'md'` (por defecto), `'sm'` o `'none'` (para tablas que
  llegan al borde). `as="article" | "li"…` cambia la etiqueta.
- `Section`: título (`h2`; `headingLevel="h3"` dentro de otra sección), `description` y `action`
  opcionales. Con `id` etiqueta la región (`aria-labelledby`) y permite enlazar a `#id`.

## Tablas: `Table`, `THead`, `TBody`, `Tr`, `Th`, `Td`

```tsx
<Table caption="Cotizaciones">
  <THead>
    <Tr>
      <Th>Símbolo</Th>
      <Th numeric>Precio</Th>
      <Th numeric>Cambio %</Th>
    </Tr>
  </THead>
  <TBody>
    {rows.map((row) => (
      <Tr key={row.symbol} hoverable>
        <Td>
          <Link href={instrumentHref(row.symbol)}>{row.symbol}</Link>
        </Td>
        <Td numeric>{formatPrice(row.price, row.currency, { type: row.type })}</Td>
        <Td numeric>
          <PriceChange changePercent={row.changePercent} show="percent" />
        </Td>
      </Tr>
    ))}
  </TBody>
</Table>
```

- `Th numeric` y `Td numeric` alinean a la derecha con `tabular` y sin partir la línea.
- `Table` ya va dentro de un contenedor con desplazamiento horizontal (móvil) y `relative`: así los
  textos `sr-only` de las celdas (`position: absolute`) quedan dentro de la tabla y no ensanchan la
  página. `caption` es un
  título solo para lectores de pantalla; `dense` compacta las filas.
- `Th` lleva `scope="col"`; para cabeceras de fila usa `<Th scope="row">`.

## `SortableTh`

Cabecera de columna ordenable (`aria-sort` y una flecha decorativa con la dirección). Va dentro de una
`THead`. Con `onSort` es un botón (el orden vive en el estado del componente: el portafolio); con
`href` es un enlace (el orden vive en la URL: el filtro de acciones).

```tsx
<SortableTh active={sort.key === 'value'} direction={sort.direction} onSort={() => sortBy('value')}>
  Valor
</SortableTh>
<SortableTh active={sort.field === 'rsi'} direction={sort.dir} href={sortHref(query, 'rsi')}>
  RSI (14)
</SortableTh>
```

- `numeric` (por defecto sí) alinea a la derecha; `numeric={false}` a la izquierda. El `href` no
  desplaza la página al principio salvo que pases `scroll`.

## `Skeleton`

Marcador mientras carga algo. Decorativo (`aria-hidden`); marca el contenedor con `aria-busy`. Se
anima solo si el usuario no pide menos movimiento.

```tsx
<div aria-busy="true">
  <Skeleton className="h-6 w-32" />
  <Skeleton className="mt-2 h-40 w-full" />
</div>
```

## `Tabs`

Pestañas que son rutas: cada una es un `next/link` y la activa lleva `aria-current="page"`. La
activa se calcula con la URL actual.

```tsx
<Tabs
  aria-label={`Secciones de ${symbol}`}
  items={[
    { href: instrumentHref(symbol), label: 'Resumen', exact: true },
    { href: instrumentHref(symbol, 'grafico'), label: 'Gráfico' },
    { href: instrumentHref(symbol, 'historicos'), label: 'Datos históricos' },
  ]}
/>
```

- Marca `exact: true` en la pestaña base (el resumen), o se marcaría también en sus subrutas.
- `activeHref` fuerza la pestaña activa si no quieres depender de la URL.

## `Badge`

```tsx
<Badge>Próximamente</Badge>
<Badge variant="warning">Retraso 15 min</Badge>
<Badge variant="info">ETF</Badge>
```

Variantes: `neutral` (por defecto), `info`, `positive`, `negative` y `warning`.

## `FlashOnChange`

Destello breve de fondo (verde si el valor sube, rojo si baja) cuando cambia. Envuelve solo el
texto que cambia. No destella con el primer valor y no hace nada con `prefers-reduced-motion`.

```tsx
<FlashOnChange value={quote.price}>{formatPrice(quote.price, currency)}</FlashOnChange>
<FlashOnChange value={quote.price} direction={priceDirection}>
  <PriceChange changePercent={quote.changePercent} show="percent" />
</FlashOnChange>
```

- `value`: lo que se vigila (si es un número, el color sale de compararlo con el anterior).
- `direction` fuerza el color (`'up' | 'down' | 'neutral'`) y `duration` la duración en ms (700).
- Usa la Web Animations API; no necesita CSS global.

## `Modal` y `ConfirmDialog`

`Modal` es un diálogo modal accesible (portal, foco atrapado, Escape y clic fuera lo cierran, el
fondo no se desplaza). `locked` impide cerrarlo mientras hay un envío en curso.

```tsx
<Modal open={open} onClose={close} title="Añadir operación" description="Ayuda" locked={busy}>
  <form>…</form>
</Modal>
```

`ConfirmDialog` es la confirmación de una acción destructiva sobre un `Modal`: botón rojo que
ejecuta `onConfirm` una sola vez (los clics repetidos no la duplican), error visible si falla y
diálogo abierto para reintentar. Quien lo usa decide cuándo cerrarlo.

```tsx
<ConfirmDialog
  open={alert !== null}
  onClose={close}
  title="¿Borrar esta alerta?"
  description="AAPL: precio por encima de 200"
  confirmLabel="Borrar alerta"
  onConfirm={async () => {
    await deleteAlert(id);
    close();
  }}
  describeError={(failure) => 'No se pudo borrar la alerta.'}
>
  No se puede deshacer.
</ConfirmDialog>
```

## `cx`

`cx('a', cond && 'b')` une clases descartando los valores vacíos.

## Utilidades de `@/lib` que van de la mano

| Módulo                | Qué da                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `@/lib/format`        | `formatPrice`, `formatChange`, `formatPercent`, `formatVolume`, `formatNumber`, fechas (es-MX)     |
| `@/lib/local-time`    | `<LocalTime iso>`: hora en la zona del navegador (solo tras montar, para no romper la hidratación) |
| `@/lib/links`         | `instrumentHref(symbol, tab?)` → `/instrumento/<slug>[/grafico]`                                   |
| `@/lib/trend`         | `getTrend`, `TREND_TEXT_CLASS`, `TREND_LABEL`                                                      |
| `@/lib/api`           | `searchInstruments`, `getInstrument`, `getQuote`, `getCandles`, `getMarketOverview`, `ApiError`    |
| `@/lib/realtime`      | `useLiveQuotes`, `useLiveQuote`, `useRealtimeStatus` (WebSocket)                                   |
| `@/lib/use-is-client` | `useIsClient()`: `false` en el servidor y al hidratar, `true` después                              |

Reglas de formato: precios con los decimales del activo (divisas 4 o 5, cripto 2 o más, acciones 2),
`GBX` (peniques de Londres) siempre como `GBX`, porcentajes ya en porcentaje (`changePercent` 0.66 → `+0.66%`), volumen compacto
(`1.2 M`) y fechas de sesión siempre en UTC (`formatSessionDate`).

## Cómo probar un componente

Tests con Vitest y Testing Library, junto al componente (`*.test.tsx`) y con
`// @vitest-environment jsdom` en la primera línea. `Tabs` necesita simular
`vi.mock('next/navigation', () => ({ usePathname: () => '/ruta' }))` (ver `tabs.test.tsx`).
