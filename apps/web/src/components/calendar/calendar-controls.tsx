import Link from 'next/link';
import { cx } from '@/components/ui';
import { weekTitle } from '@/lib/calendar/dates';
import { calendarHref } from '@/lib/calendar/href';
import { shiftWeek } from '@/lib/calendar/week';

const PILL =
  'inline-flex rounded-full border px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors';
const PILL_IDLE = 'bg-surface text-muted-foreground hover:bg-surface-muted hover:text-foreground';
const PILL_ACTIVE = 'border-accent bg-accent text-accent-foreground';

export interface CalendarControlsProps {
  /** Lunes de la semana que se enseña. */
  week: string;
  /** `?semana=` de la URL: los filtros lo conservan tal cual (sin él, "la semana de hoy"). */
  weekParam: string | null;
  /** La semana que se enseña es la "de hoy" (la que da "Esta semana"). */
  isCurrentWeek: boolean;
  mineOnly: boolean;
  includeAll: boolean;
  /** Empresas sin estimaciones que el filtro oculta (o mostraría); 0 si no hay o no se sabe. */
  withoutFigures: number;
}

/**
 * Navegación entre semanas ("Semana anterior", "Esta semana", "Semana siguiente") con el título de
 * la semana, y los filtros "Todas" / "Mis valores" y "Incluir empresas sin estimaciones". Todo son
 * enlaces: el estado vive en la URL (`?semana=`, `?ver=mios`, `?todas=1`). La semana conserva los
 * filtros y los filtros conservan la semana. Las opciones pasan a la línea siguiente si no caben (en
 * el móvil no hay desplazamiento horizontal).
 */
export function CalendarControls({
  week,
  weekParam,
  isCurrentWeek,
  mineOnly,
  includeAll,
  withoutFigures,
}: CalendarControlsProps) {
  const filters = { mineOnly, includeAll };
  return (
    <div className="space-y-3">
      <nav aria-label="Semana" className="space-y-2">
        <h2 className="text-lg font-semibold tracking-tight">{weekTitle(week)}</h2>
        <ul className="flex flex-wrap gap-2">
          <li>
            <Link
              href={calendarHref({ ...filters, week: shiftWeek(week, -1) })}
              scroll={false}
              className={cx(PILL, PILL_IDLE)}
            >
              Semana anterior
            </Link>
          </li>
          <li>
            <Link
              href={calendarHref(filters)}
              aria-current={isCurrentWeek ? 'true' : undefined}
              scroll={false}
              className={cx(PILL, isCurrentWeek ? PILL_ACTIVE : PILL_IDLE)}
            >
              Esta semana
            </Link>
          </li>
          <li>
            <Link
              href={calendarHref({ ...filters, week: shiftWeek(week, 1) })}
              scroll={false}
              className={cx(PILL, PILL_IDLE)}
            >
              Semana siguiente
            </Link>
          </li>
        </ul>
      </nav>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <nav aria-label="Qué empresas ver">
          <ul className="flex flex-wrap gap-2">
            {[
              { label: 'Todas', mine: false },
              { label: 'Mis valores', mine: true },
            ].map((option) => {
              const current = option.mine === mineOnly;
              return (
                <li key={option.label}>
                  <Link
                    href={calendarHref({ week: weekParam, includeAll, mineOnly: option.mine })}
                    aria-current={current ? 'true' : undefined}
                    scroll={false}
                    className={cx(PILL, current ? PILL_ACTIVE : PILL_IDLE)}
                  >
                    {option.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        {withoutFigures > 0 && (
          <Link
            href={calendarHref({ week: weekParam, mineOnly, includeAll: !includeAll })}
            scroll={false}
            className="text-sm font-medium text-accent hover:underline"
          >
            {includeAll
              ? `Ocultar empresas sin estimaciones (${withoutFigures})`
              : `Incluir empresas sin estimaciones (${withoutFigures})`}
          </Link>
        )}
      </div>
    </div>
  );
}
