'use client';

import type { EarningsCalendarItem } from '@invertir/shared';
import Link from 'next/link';
import { useId, useState } from 'react';
import { StarIcon } from '@/components/favorites/star-icon';
import { Table, TBody, Td, Th, THead, Tr, cx } from '@/components/ui';
import { dayHeading } from '@/lib/calendar/dates';
import { isDepositaryReceipt } from '@/lib/calendar/depositary';
import {
  fiscalPeriodLabel,
  formatEps,
  formatRevenue,
  hourTitle,
  surpriseDisplay,
  type SurpriseTone,
} from '@/lib/calendar/format';
import type { DayGroup, SessionGroup } from '@/lib/calendar/group';
import { NO_VALUE } from '@/lib/format';
import { instrumentHref } from '@/lib/links';

const TONE_CLASS: Record<SurpriseTone, string> = {
  positive: 'text-positive',
  negative: 'text-negative',
  neutral: '',
};

const SURPRISE_TITLE = 'Sorpresa: cuánto mejor (o peor) salió que lo esperado';
const FISCAL_TITLE = 'Periodo fiscal de la empresa: puede no coincidir con el trimestre natural';
const MINE_TEXT = 'Uno de tus valores';
const ADR_TEXT = 'Empresa extranjera: sus cifras pueden estar en su moneda local';

/** Símbolo (con enlace a su ficha si está en el catálogo), estrella si es mío y nombre. */
function Company({
  item,
  nameClassName = 'max-w-48',
}: {
  item: EarningsCalendarItem;
  /** Ancho máximo del nombre, que se corta con puntos suspensivos si no cabe. */
  nameClassName?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        {item.instrument ? (
          <Link
            href={instrumentHref(item.symbol)}
            className="font-semibold text-accent hover:underline"
          >
            {item.symbol}
          </Link>
        ) : (
          <span className="font-semibold">{item.symbol}</span>
        )}
        {item.mine && (
          <span className="inline-flex text-accent" title={MINE_TEXT}>
            <StarIcon filled width={14} height={14} />
            <span className="sr-only">{MINE_TEXT}</span>
          </span>
        )}
        {isDepositaryReceipt(item.instrument?.name) && (
          <span
            title={ADR_TEXT}
            className="rounded border px-1 text-[0.625rem] leading-4 font-medium text-muted-foreground"
          >
            <span aria-hidden="true">ADR</span>
            <span className="sr-only">{ADR_TEXT}</span>
          </span>
        )}
      </div>
      {item.instrument && (
        <p
          className={cx('truncate text-xs text-muted-foreground', nameClassName)}
          title={item.instrument.name}
        >
          {item.instrument.name}
        </p>
      )}
    </div>
  );
}

/** Resultado real de una magnitud, con su sorpresa; "—" mientras la empresa no presenta. */
function Actual({
  value,
  estimate,
  format,
  stacked,
}: {
  value: number | null;
  estimate: number | null;
  format: (value: number | null) => string;
  /** La sorpresa va debajo del valor (tabla) o a su lado (tarjeta). */
  stacked: boolean;
}) {
  if (value === null) return <span className="text-muted-foreground">{NO_VALUE}</span>;
  const surprise = surpriseDisplay(value, estimate);
  const tone = surprise ? TONE_CLASS[surprise.tone] : '';
  return (
    <span className={cx(stacked ? 'block' : 'inline-flex flex-wrap items-baseline gap-x-1.5')}>
      <span className={cx('font-medium', tone)}>{format(value)}</span>
      {surprise && (
        <span title={SURPRISE_TITLE} className={cx('text-xs', stacked && 'block', tone)}>
          {surprise.text}
        </span>
      )}
    </span>
  );
}

const COLUMNS = 6;

function ItemRow({ item }: { item: EarningsCalendarItem }) {
  return (
    <Tr>
      <Td>
        <Company item={item} nameClassName="max-w-full" />
      </Td>
      <Td className="whitespace-nowrap text-muted-foreground" title={FISCAL_TITLE}>
        {fiscalPeriodLabel(item)}
      </Td>
      <Td numeric>{formatEps(item.epsEstimate)}</Td>
      <Td numeric>
        <Actual value={item.epsActual} estimate={item.epsEstimate} format={formatEps} stacked />
      </Td>
      <Td numeric>{formatRevenue(item.revenueEstimate)}</Td>
      <Td numeric>
        <Actual
          value={item.revenueActual}
          estimate={item.revenueEstimate}
          format={formatRevenue}
          stacked
        />
      </Td>
    </Tr>
  );
}

/** Tabla del día (desde `md`): un bloque por momento de la sesión, con las columnas alineadas. */
function DayTable({ sessions, caption }: { sessions: SessionGroup[]; caption: string }) {
  return (
    <Table caption={caption} className="table-fixed" wrapperClassName="hidden md:block">
      {/* Anchos fijos: las columnas quedan alineadas de un día a otro y el nombre se corta si no cabe. */}
      <colgroup>
        <col />
        <col className="w-24" />
        <col className="w-20" />
        <col className="w-24" />
        <col className="w-28" />
        <col className="w-32" />
      </colgroup>
      <THead>
        <Tr>
          <Th>Empresa</Th>
          <Th title={FISCAL_TITLE} className="whitespace-normal">
            Periodo fiscal
          </Th>
          <Th numeric>BPA est.</Th>
          <Th numeric>BPA real</Th>
          <Th numeric>Ingresos est.</Th>
          <Th numeric>Ingresos reales</Th>
        </Tr>
      </THead>
      {sessions.map((session) => (
        <TBody key={session.hour ?? 'sin-hora'}>
          <Tr>
            <Th
              scope="rowgroup"
              colSpan={COLUMNS}
              className="bg-surface-muted/50 py-1.5 text-xs font-semibold"
            >
              {hourTitle(session.hour)}
              <span className="font-normal"> · {session.items.length}</span>
            </Th>
          </Tr>
          {session.items.map((item) => (
            <ItemRow key={`${item.date}|${item.symbol}`} item={item} />
          ))}
        </TBody>
      ))}
    </Table>
  );
}

/** Magnitud (BPA o ingresos) de una tarjeta: estimado y real, con la sorpresa junto al real. */
function CardMetric({
  label,
  estimate,
  actual,
  format,
}: {
  label: string;
  estimate: number | null;
  actual: number | null;
  format: (value: number | null) => string;
}) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular min-w-0">
        <span className="sr-only">Estimado: </span>
        {format(estimate)}
      </dd>
      <dd className="tabular min-w-0">
        <span className="sr-only">Real: </span>
        <Actual value={actual} estimate={estimate} format={format} stacked={false} />
      </dd>
    </>
  );
}

function ItemCard({ item }: { item: EarningsCalendarItem }) {
  return (
    <li className="rounded-lg border bg-surface p-3">
      <div className="flex items-start justify-between gap-3">
        <Company item={item} />
        <span className="shrink-0 text-xs text-muted-foreground" title={FISCAL_TITLE}>
          {fiscalPeriodLabel(item)}
        </span>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <span aria-hidden="true" />
        <span aria-hidden="true" className="text-xs text-muted-foreground">
          Estimado
        </span>
        <span aria-hidden="true" className="text-xs text-muted-foreground">
          Real
        </span>
        <CardMetric
          label="BPA"
          estimate={item.epsEstimate}
          actual={item.epsActual}
          format={formatEps}
        />
        <CardMetric
          label="Ingresos"
          estimate={item.revenueEstimate}
          actual={item.revenueActual}
          format={formatRevenue}
        />
      </dl>
    </li>
  );
}

/** Tarjetas compactas del día (en el móvil): un título y una lista por momento de la sesión. */
function DayCards({ sessions }: { sessions: SessionGroup[] }) {
  return (
    <div className="space-y-4 md:hidden">
      {sessions.map((session) => (
        <div key={session.hour ?? 'sin-hora'}>
          <h4 className="text-xs font-semibold text-muted-foreground">
            {hourTitle(session.hour)}
            <span className="font-normal"> · {session.items.length}</span>
          </h4>
          <ul className="mt-1.5 space-y-2">
            {session.items.map((item) => (
              <ItemCard key={`${item.date}|${item.symbol}`} item={item} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function companiesText(count: number): string {
  return count === 1 ? '1 empresa' : `${count} empresas`;
}

/**
 * Las empresas de un día: encabezado con la fecha (y "Hoy", "Mañana" o "Ayer") y su número, y los
 * grupos por momento de la sesión. Enseña las 20 más grandes y un botón para ver el
 * resto. Tabla desde `md` y tarjetas debajo (los dos están en el HTML y el CSS elige uno).
 */
export function CalendarDay({
  day,
  today,
  weekYear,
}: {
  day: DayGroup;
  /** Hoy en el día de calendario de quien mira; `null` hasta que se sabe (el servidor no lo sabe). */
  today: string | null;
  weekYear: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const headingId = useId();
  const heading = dayHeading(day.date, { today, weekYear });
  const sessions = expanded || day.rest === 0 ? day.sessions : day.featured;

  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <div className="flex items-baseline justify-between gap-3 border-b pb-1.5">
        <h3 id={headingId} className="text-sm font-semibold">
          {heading}
        </h3>
        <p className="shrink-0 text-xs text-muted-foreground">{companiesText(day.total)}</p>
      </div>
      <DayTable sessions={sessions} caption={`Resultados: ${heading}`} />
      <DayCards sessions={sessions} />
      {day.rest > 0 && (
        <div className="flex justify-center">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="inline-flex cursor-pointer items-center rounded-md border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-muted"
          >
            {expanded
              ? `Ver solo las ${day.total - day.rest} mayores`
              : day.rest === 1
                ? 'Ver la empresa restante'
                : `Ver las ${day.rest} restantes`}
          </button>
        </div>
      )}
    </section>
  );
}
