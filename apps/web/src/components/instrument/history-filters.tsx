import { cx } from '@/components/ui';
import Link from 'next/link';
import { MIN_DATE } from './lib/dates';
import {
  HISTORY_INTERVALS,
  HISTORY_INTERVAL_LABELS,
  HISTORY_SHORTCUTS,
  activeShortcut,
  historyHref,
  shortcutPeriod,
  type HistoryParams,
} from './lib/history-params';

const PILL =
  'inline-flex h-9 min-w-9 items-center justify-center rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors sm:h-8';
const PILL_ACTIVE = 'bg-accent text-accent-foreground';
const PILL_IDLE = 'text-muted-foreground hover:bg-surface-muted hover:text-foreground';

export interface HistoryFiltersProps {
  symbol: string;
  /** Estado actual (ya validado). */
  params: HistoryParams;
  /** Fecha de hoy en UTC (`YYYY-MM-DD`): el final de los atajos. */
  today: string;
}

/**
 * Filtros de la tabla de históricos. Todo son enlaces o un formulario GET: el estado vive en la URL
 * (`interval`, `from`, `to`, `page`), así que es navegable y compartible y funciona sin
 * JavaScript. Cambiar de intervalo o de periodo vuelve a la página 1.
 */
export function HistoryFilters({ symbol, params, today }: HistoryFiltersProps) {
  const active = activeShortcut(params, today);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <nav aria-label="Intervalo de las velas" className="flex flex-wrap gap-1">
          {HISTORY_INTERVALS.map((interval) => (
            <Link
              key={interval}
              href={historyHref(symbol, { ...params, interval, page: 1 })}
              aria-current={params.interval === interval ? 'true' : undefined}
              className={cx(PILL, params.interval === interval ? PILL_ACTIVE : PILL_IDLE)}
            >
              {HISTORY_INTERVAL_LABELS[interval]}
            </Link>
          ))}
        </nav>

        <nav aria-label="Periodo" className="flex flex-wrap gap-1">
          {HISTORY_SHORTCUTS.map(({ id, label }) => (
            <Link
              key={id}
              href={historyHref(symbol, { ...params, ...shortcutPeriod(id, today), page: 1 })}
              aria-current={active === id ? 'true' : undefined}
              className={cx(PILL, active === id ? PILL_ACTIVE : PILL_IDLE)}
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>

      <form
        method="get"
        action={historyHref(symbol, params).split('?')[0]}
        className="flex flex-wrap items-end gap-x-3 gap-y-2"
      >
        <input type="hidden" name="interval" value={params.interval} />
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Desde
          <input
            type="date"
            name="from"
            defaultValue={params.from}
            min={MIN_DATE}
            required
            className="h-9 rounded-md border bg-surface px-2 text-sm text-foreground sm:h-8"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Hasta
          <input
            type="date"
            name="to"
            defaultValue={params.to}
            min={MIN_DATE}
            required
            className="h-9 rounded-md border bg-surface px-2 text-sm text-foreground sm:h-8"
          />
        </label>
        <button
          type="submit"
          className="inline-flex h-9 cursor-pointer items-center rounded-md border bg-surface px-3 text-sm font-medium hover:bg-surface-muted sm:h-8"
        >
          Aplicar
        </button>
      </form>
    </div>
  );
}
