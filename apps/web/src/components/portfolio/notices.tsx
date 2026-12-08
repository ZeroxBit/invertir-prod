'use client';

import type { MarketDataKind, PortfolioWarning } from '@invertir/shared';
import { Card, Skeleton } from '@/components/ui';
import { groupWarnings, listParts } from '@/lib/portfolio/format';

/** Aviso de precios simulados: las ganancias no son reales. Solo con `marketDataKind === 'mock'`. */
export function MockDataNotice({ kind }: { kind: MarketDataKind | null }) {
  if (kind !== 'mock') return null;
  return (
    <p
      role="note"
      className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm"
      data-testid="mock-notice"
    >
      <strong className="font-semibold text-warning">Precios simulados.</strong> Las cotizaciones
      son datos de prueba, así que las ganancias y los valores de esta página no son reales.
    </p>
  );
}

/**
 * Lista de los datos que faltan en el portafolio (nunca se rellenan con ceros): una viñeta por
 * TIPO de aviso con todos sus símbolos, no una por símbolo ("Sin cotización: AAPL y SAP. No se
 * pueden calcular sus valores ni sus ganancias.").
 */
export function WarningsNotice({ warnings }: { warnings: readonly PortfolioWarning[] }) {
  const groups = groupWarnings(warnings);
  if (groups.length === 0) return null;
  return (
    <section
      aria-labelledby="portafolio-avisos"
      className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm"
      data-testid="warnings-notice"
    >
      <h2 id="portafolio-avisos" className="font-semibold text-warning">
        Faltan algunos datos
      </h2>
      <p className="mt-0.5 text-muted-foreground">
        Lo que no se puede calcular aparece como «Sin dato»; no se inventa ni se cuenta como cero.
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {groups.map((group) => (
          <li key={group.code} data-code={group.code} className="break-words">
            <span className="font-medium">{group.title}:</span>{' '}
            {listParts(group.items).map((part, index) => {
              if (!part.item) return part.text;
              // El símbolo (o el par) no se parte nunca; la fecha que lo acompaña sí puede bajar de
              // línea. Con muchos símbolos la línea parte entre ellos.
              const [symbol = '', ...rest] = part.text.split(' ');
              return (
                <span key={index}>
                  <span className="whitespace-nowrap">{symbol}</span>
                  {rest.length > 0 ? ` ${rest.join(' ')}` : ''}
                </span>
              );
            })}
            . {group.consequence}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Esqueleto mientras carga el portafolio. */
export function PortfolioSkeleton() {
  return (
    <div aria-busy="true" role="status" className="space-y-6" data-testid="portfolio-loading">
      <span className="sr-only">Cargando el portafolio…</span>
      <div className="grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <Card key={index} className="space-y-3">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-8 w-40" />
          </Card>
        ))}
      </div>
      <Card>
        <Skeleton className="h-64 w-full" />
      </Card>
      <Card className="space-y-3">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-6 w-full" />
        ))}
      </Card>
    </div>
  );
}

/** La API no responde: mensaje y reintento. */
export function PortfolioError({ onRetry }: { onRetry: () => void }) {
  return (
    <Card
      role="alert"
      className="space-y-3 border-negative/40 bg-negative/10"
      data-testid="portfolio-error"
    >
      <div>
        <h2 className="font-semibold text-negative">No se pudo cargar el portafolio</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          La API no respondió. Revisa que esté en marcha e inténtalo de nuevo; tus operaciones no se
          pierden.
        </p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="h-9 cursor-pointer rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
      >
        Reintentar
      </button>
    </Card>
  );
}

/** Portafolio sin operaciones: explica qué es y ofrece la primera. */
export function PortfolioEmpty({ onAdd }: { onAdd: () => void }) {
  return (
    <Card className="mx-auto max-w-2xl space-y-4 py-8 text-center" data-testid="portfolio-empty">
      <h2 className="text-xl font-semibold tracking-tight">Aún no tienes operaciones</h2>
      <p className="mx-auto max-w-prose text-sm text-muted-foreground">
        Aquí ves cuánto vale lo que tienes y cuánto has ganado o perdido. Registra tus compras,
        ventas, dividendos y splits de acciones, ETF y cripto; las posiciones y las ganancias se
        calculan solas a partir de ellas. Todo se queda en tu equipo.
      </p>
      <div>
        <button
          type="button"
          onClick={onAdd}
          className="h-10 cursor-pointer rounded-md bg-accent px-5 text-sm font-medium text-accent-foreground hover:opacity-90"
        >
          Añadir la primera operación
        </button>
      </div>
    </Card>
  );
}
