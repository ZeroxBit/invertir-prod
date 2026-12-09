'use client';

import {
  EARNINGS_CALENDAR_RETENTION_DAYS,
  type EarningsCalendarResponse,
  type EarningsCalendarState,
} from '@invertir/shared';
import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { NewsInlineNote, NewsNotice, RetryNewsButton } from '@/components/news/news-states';
import { browserTimeZone } from '@/components/news/news-time';
import { Card, Skeleton } from '@/components/ui';
import { getEarningsCalendar } from '@/lib/api';
import { STALE_AFTER_MINUTES } from '@/lib/calendar/constants';
import { dayMonth, weekYear } from '@/lib/calendar/dates';
import { filterItems } from '@/lib/calendar/filters';
import { groupByDay, type DayGroup } from '@/lib/calendar/group';
import { calendarHref } from '@/lib/calendar/href';
import type { FetchCalendarWeek } from '@/lib/calendar/types';
import {
  useEarningsCalendar,
  type EarningsCalendar,
  type InitialCalendar,
} from '@/lib/calendar/use-earnings-calendar';
import {
  defaultWeek,
  isBeyondRetention,
  weekCoverage,
  weekEnd,
  type WeekCoverage,
} from '@/lib/calendar/week';
import { DEFAULT_TIME_ZONE } from '@/lib/format';
import { describeAge, minutesSince } from '@/lib/news/age';
import { dayKey } from '@/lib/news/group-by-day';
import { useNow } from '@/lib/news/use-now';
import { useIsClient } from '@/lib/use-is-client';
import { CalendarControls } from './calendar-controls';
import { CalendarDay } from './calendar-day';

/** Texto de la espera mientras se descarga el calendario. */
export const DOWNLOADING_TEXT = 'Descargando el calendario…';

/** Pide una semana al navegador, sin caché y con la señal que cancela al cambiar de semana. */
const fetchCalendarWeek: FetchCalendarWeek = (week, signal) =>
  getEarningsCalendar({ from: week, to: weekEnd(week) }, { signal, cache: 'no-store' });

/** Esqueleto con un texto de espera (región de estado ocupada). */
function CalendarLoading({ text }: { text: string }) {
  return (
    <div role="status" aria-busy="true" className="space-y-3">
      <p className="text-sm text-muted-foreground">{text}</p>
      <div aria-hidden="true" className="space-y-2">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-12 w-full" />
        ))}
      </div>
    </div>
  );
}

/** "Actualizado hace 12 min" y, si hace más de 3 horas y no hay descarga en marcha, el aviso del worker. */
function Freshness({ state }: { state: EarningsCalendarState }) {
  const now = useNow();
  // Hasta montarse en el navegador no se sabe qué hora es: no se pinta nada (como el servidor).
  if (state.updatedAt === null || now === null) return null;
  const minutes = minutesSince(state.updatedAt, now);
  if (minutes === null) return null;
  const stale = minutes >= STALE_AFTER_MINUTES && !state.refreshing && state.status !== 'loading';

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Actualizado <time dateTime={state.updatedAt}>{describeAge(minutes)}</time>
      </p>
      {stale && (
        <Card role="alert" padding="sm" className="border-warning/40 bg-warning/10 text-sm">
          El calendario no se está actualizando: el worker, el servicio que descarga los datos,
          parece no estar en marcha.
        </Card>
      )}
    </div>
  );
}

/** Aviso sobre datos que sí se enseñan pero no se pudieron actualizar; `null` si no hace falta. */
function staleNoteOf(response: EarningsCalendarResponse, failed: boolean): string | null {
  const { status, message } = response.state;
  if (status === 'error' || failed) {
    return 'No se pudo actualizar el calendario: se muestran los últimos datos descargados.';
  }
  if (status === 'unavailable') return message ?? 'No se puede actualizar el calendario ahora.';
  return null;
}

/**
 * Nota sobre una semana que solo está descargada en parte: "Datos desde el 18 de noviembre." si le
 * faltan los primeros días y "Datos hasta el 10 de marzo." si le faltan los últimos. `null` si está
 * completa.
 */
function partialNoteOf(coverage: Extract<WeekCoverage, { kind: 'covered' }>): string | null {
  const notes = [
    coverage.startsBefore && `Datos desde el ${dayMonth(coverage.startsBefore)}.`,
    coverage.endsAfter && `Datos hasta el ${dayMonth(coverage.endsAfter)}.`,
  ].filter(Boolean);
  return notes.length > 0 ? notes.join(' ') : null;
}

const CONNECTION_PROBLEM =
  'No pudimos obtener el calendario en este momento. Es un problema temporal: puedes volver a intentarlo.';

const LINK_CLASS = 'text-sm font-medium text-accent hover:underline';

/** Título y enlace del aviso cuando no hay ninguna empresa que enseñar en la semana. */
function emptyNotice({
  items,
  week,
  today,
  outside,
  mineOnly,
  includeAll,
  weekParam,
  withoutFigures,
}: {
  /** Empresas que trajo la API, antes de filtrar. */
  items: number;
  week: string;
  /** Hoy, para saber si la semana ya no se guarda; `null` si no se sabe. */
  today: string | null;
  outside: WeekCoverage;
  mineOnly: boolean;
  includeAll: boolean;
  weekParam: string | null;
  withoutFigures: number;
}): { title: string; action: ReactNode } {
  if (items === 0 && outside.kind === 'before') {
    // Sin saber qué día es hoy, se da por buena la explicación de que no se descargó.
    if (today !== null && isBeyondRetention(week, today)) {
      return {
        title: `El calendario solo guarda los últimos ${EARNINGS_CALENDAR_RETENTION_DAYS} días.`,
        action: null,
      };
    }
    return {
      title: `No hay datos de esa semana: el calendario empieza el ${dayMonth(outside.from, true)}.`,
      action: null,
    };
  }
  if (items === 0 && outside.kind === 'after') {
    return {
      title: `Todavía no hay datos de esa semana: el calendario llega hasta el ${dayMonth(outside.to, true)}.`,
      action: null,
    };
  }
  if (items === 0 && outside.kind === 'none') {
    return { title: 'Todavía no hay datos de esa semana.', action: null };
  }
  if (mineOnly) {
    return {
      title: 'Ninguno de tus valores presenta resultados esta semana.',
      action: (
        <Link
          href={calendarHref({ week: weekParam, includeAll })}
          scroll={false}
          className={LINK_CLASS}
        >
          Ver todas las empresas
        </Link>
      ),
    };
  }
  if (items === 0)
    return { title: 'No hay presentaciones de resultados esta semana.', action: null };
  return {
    title: 'Ninguna empresa con estimaciones presenta resultados esta semana.',
    action: (
      <Link
        href={calendarHref({ week: weekParam, includeAll: true })}
        scroll={false}
        className={LINK_CLASS}
      >
        {`Incluir empresas sin estimaciones (${withoutFigures})`}
      </Link>
    ),
  };
}

interface CalendarBodyProps {
  response: EarningsCalendarResponse | null;
  feed: EarningsCalendar;
  week: string;
  today: string | null;
  /** El día con el que se decide si una semana ya no se guarda: el local o, sin él, el del servidor. */
  retentionToday: string | null;
  mineOnly: boolean;
  includeAll: boolean;
  /** `?semana=` de la URL, para los enlaces de los estados vacíos. */
  weekParam: string | null;
  withoutFigures: number;
  days: DayGroup[];
  visibleCount: number;
}

/** Todo lo que hay bajo los controles: la lista de días o el estado que la sustituye. */
function CalendarBody({
  response,
  feed,
  week,
  today,
  retentionToday,
  mineOnly,
  includeAll,
  weekParam,
  withoutFigures,
  days,
  visibleCount,
}: CalendarBodyProps) {
  const retry = <RetryNewsButton onClick={feed.retry} busy={feed.loading} />;

  if (response === null) {
    if (feed.loading) return <CalendarLoading text="Cargando el calendario…" />;
    return (
      <NewsNotice title="No se pudo cargar el calendario" role="alert" action={retry}>
        {CONNECTION_PROBLEM}
      </NewsNotice>
    );
  }

  const { items, state, coverage } = response;
  const hasData = coverage.from !== null;

  if (items.length === 0 && !hasData) {
    if (feed.busy && !feed.slow) return <CalendarLoading text={DOWNLOADING_TEXT} />;
    if (feed.busy) {
      return (
        <NewsNotice title="Está tardando más de lo normal" action={retry}>
          El calendario sigue descargándose. Si el worker no está en marcha, no llegará.
        </NewsNotice>
      );
    }
    if (state.status === 'unavailable' || state.status === 'error') {
      return (
        <NewsNotice
          title={
            state.status === 'error'
              ? 'No se pudo descargar el calendario'
              : 'El calendario no está disponible'
          }
          role={state.status === 'error' ? 'alert' : 'status'}
          action={retry}
        >
          {state.message ?? 'La fuente no respondió. Volveremos a intentarlo.'}
        </NewsNotice>
      );
    }
    if (feed.failed) {
      return (
        <NewsNotice title="No se pudo actualizar el calendario" role="alert" action={retry}>
          {CONNECTION_PROBLEM}
        </NewsNotice>
      );
    }
  }

  const staleNote = hasData ? staleNoteOf(response, feed.failed) : null;
  const outside = weekCoverage(week, coverage);
  const partial = outside.kind === 'covered' ? partialNoteOf(outside) : null;
  const note = (staleNote || partial) && (
    <div className="space-y-1">
      {staleNote && <NewsInlineNote>{staleNote}</NewsInlineNote>}
      {partial && <p className="text-xs text-muted-foreground">{partial}</p>}
    </div>
  );

  if (visibleCount === 0) {
    const { title, action } = emptyNotice({
      items: items.length,
      week,
      today: retentionToday,
      outside,
      mineOnly,
      includeAll,
      weekParam,
      withoutFigures,
    });
    return (
      <div className="space-y-3">
        {note}
        <NewsNotice title={title}>{action}</NewsNotice>
      </div>
    );
  }

  const year = weekYear(week);
  return (
    <div className="space-y-6">
      {note}
      {days.map((day) => (
        <CalendarDay key={day.date} day={day} today={today} weekYear={year} />
      ))}
    </div>
  );
}

export interface CalendarViewProps {
  /** El lunes de `?semana=`, o `null` si la URL no lo lleva (entonces se enseña la semana "de hoy"). */
  weekParam: string | null;
  /** Lo que el servidor cargó (de la semana de la URL, o de la "de hoy" en UTC). */
  initial: InitialCalendar;
  /** `?ver=mios`. */
  mineOnly: boolean;
  /** `?todas=1`. */
  includeAll: boolean;
  /**
   * El día de hoy según el servidor (en UTC, `YYYY-MM-DD`). Solo sirve para decidir si una semana
   * ya no se guarda mientras no se conoce el día local (HTML del servidor y primer pintado); nunca
   * para "Hoy", "Mañana" ni "Ayer".
   */
  serverToday?: string;
}

/**
 * La página del calendario en el navegador: controles de semana y filtros, "Actualizado hace…" y la
 * lista de días con todos sus estados. Parte de la semana que cargó el servidor y la mantiene al día
 * con `useEarningsCalendar` (sondeo mientras se descarga, refresco cada 15 min).
 *
 * Sin `?semana=`, la semana es la "de hoy" según el día LOCAL (que el servidor no conoce): el HTML del
 * servidor y la hidratación usan la de hoy en UTC y, ya montado, pasa a la local (si es otra, la
 * pide). La semana "de hoy" se fija al montar: no salta sola si la pestaña sigue abierta al cambiar
 * de día. Pon `key` con `?semana=` al usarla, para empezar de cero al cambiar de semana.
 */
export function CalendarView({
  weekParam,
  initial,
  mineOnly,
  includeAll,
  serverToday,
}: CalendarViewProps) {
  const isClient = useIsClient();
  const now = useNow();
  const timeZone = isClient ? browserTimeZone() : DEFAULT_TIME_ZONE;
  // El día de calendario de quien mira; `null` en el servidor y durante la hidratación.
  const today = now === null ? null : dayKey(new Date(now), timeZone);

  const [latchedWeek, setLatchedWeek] = useState<string | null>(null);
  let week = weekParam ?? latchedWeek ?? initial.week;
  if (weekParam === null && latchedWeek === null && today !== null) {
    week = defaultWeek(today);
    setLatchedWeek(week);
  }

  const feed = useEarningsCalendar({ week, initial, fetchWeek: fetchCalendarWeek });
  const { response } = feed;

  const filtered = useMemo(
    () => (response ? filterItems(response.items, { mineOnly, includeAll }) : null),
    [response, mineOnly, includeAll],
  );
  const days = useMemo(() => (filtered ? groupByDay(filtered.visible) : []), [filtered]);

  const isCurrentWeek = today !== null ? week === defaultWeek(today) : weekParam === null;

  return (
    <div className="space-y-5">
      <CalendarControls
        week={week}
        weekParam={weekParam}
        isCurrentWeek={isCurrentWeek}
        mineOnly={mineOnly}
        includeAll={includeAll}
        withoutFigures={filtered?.withoutFigures ?? 0}
      />
      {response && <Freshness state={response.state} />}
      <CalendarBody
        response={response}
        feed={feed}
        week={week}
        today={today}
        retentionToday={today ?? serverToday ?? null}
        mineOnly={mineOnly}
        includeAll={includeAll}
        weekParam={weekParam}
        withoutFigures={filtered?.withoutFigures ?? 0}
        days={days}
        visibleCount={filtered?.visible.length ?? 0}
      />
      <div className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
        <p>
          Las fechas y las horas son las de la bolsa de Nueva York. Los periodos son fiscales de
          cada empresa: el T2 2027 de una puede no coincidir con el trimestre natural. Dentro de
          cada día se ordenan por ingresos estimados, de mayor a menor. Estimaciones y resultados:
          Finnhub.
        </p>
        <p>
          Cifras en la moneda en que informa cada empresa: casi siempre dólares. Las marcadas como
          ADR pueden usar su moneda local (las chinas, yuanes).
        </p>
      </div>
    </div>
  );
}
