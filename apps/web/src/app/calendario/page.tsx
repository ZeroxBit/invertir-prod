import type { Metadata } from 'next';
import { CalendarView } from '@/components/calendar/calendar-view';
import { parseCalendarFilters } from '@/lib/calendar/href';
import { loadCalendarWeek } from '@/lib/calendar/load';
import { defaultWeek, parseWeekParam } from '@/lib/calendar/week';

export const metadata: Metadata = { title: 'Calendario de resultados' };

type CalendarioPageProps = {
  searchParams: Promise<{
    semana?: string | string[];
    ver?: string | string[];
    todas?: string | string[];
  }>;
};

/**
 * Calendario de resultados (`/calendario`): las empresas de EE.UU. que presentan resultados
 * trimestrales, una semana por página, agrupadas por día y por momento de la sesión. La semana y los
 * filtros viven en la URL (`?semana=YYYY-MM-DD`, cualquier día de la semana vale; `?ver=mios`;
 * `?todas=1`) y la semana se pide en el servidor.
 *
 * Sin `?semana=` el servidor pide la semana "de hoy" según el día en UTC: no conoce la zona de quien
 * mira, y `CalendarView` corrige en el navegador si su día local cae en otra semana.
 */
export default async function CalendarioPage({ searchParams }: CalendarioPageProps) {
  const params = await searchParams;
  const weekParam = parseWeekParam(params.semana);
  const { mineOnly, includeAll } = parseCalendarFilters(params);
  const serverToday = new Date().toISOString().slice(0, 10);
  const week = weekParam ?? defaultWeek(serverToday);
  const response = await loadCalendarWeek(week);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Calendario de resultados</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Empresas de EE.UU. que presentan resultados trimestrales, con las fechas de la bolsa de
          Nueva York y las estimaciones de Finnhub.
        </p>
      </header>
      <CalendarView
        key={weekParam ?? 'actual'}
        weekParam={weekParam}
        initial={{ week, response }}
        mineOnly={mineOnly}
        includeAll={includeAll}
        serverToday={serverToday}
      />
    </div>
  );
}
