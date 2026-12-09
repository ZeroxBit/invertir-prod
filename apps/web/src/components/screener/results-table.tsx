'use client';

import type { ScreenerQuery, ScreenerRow, ScreenerView } from '@invertir/shared';
import Link from 'next/link';
import { memo } from 'react';
import { StarIcon } from '@/components/favorites/star-icon';
import { Badge, Card, SortableTh, Table, TBody, Td, Th, THead, Tr, cx } from '@/components/ui';
import { instrumentHref } from '@/lib/links';
import { sortHref } from '@/lib/screener/href';
import { isDailyOnly, stalePriceTitle } from '@/lib/screener/format';
import { VIEW_COLUMNS, VIEW_LABELS } from './columns';

const MINE_TEXT = 'Uno de tus valores';

/**
 * Celdas fijas a la izquierda al desplazar la tabla en horizontal (el símbolo). Llevan fondo opaco
 * (el de la fila, también al pasar el ratón) para que lo que se desplaza no se vea por debajo, y una
 * línea a la derecha que marca dónde acaba la parte fija.
 */
const STICKY_BASE = 'sticky left-0 shadow-[1px_0_0_var(--border)]';
const STICKY_HEAD = `${STICKY_BASE} z-20 bg-[color-mix(in_srgb,var(--surface-muted)_50%,var(--surface))]`;
const STICKY_CELL = `${STICKY_BASE} z-10 bg-surface group-hover:bg-[color-mix(in_srgb,var(--surface-muted)_60%,var(--surface))]`;

function ClockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

interface RowProps {
  row: ScreenerRow;
  view: ScreenerView;
  timeZone: string;
}

/** Una fila: el símbolo con el nombre (fijo a la izquierda) y las columnas de la vista. */
const ResultRow = memo(function ResultRow({ row, view, timeZone }: RowProps) {
  const stale = row.stale ? stalePriceTitle(row.quotedAt, timeZone) : null;
  return (
    <Tr hoverable className="group" data-symbol={row.symbol}>
      <th scope="row" className={cx(STICKY_CELL, 'px-3 py-2 text-left font-normal')}>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <Link
            href={instrumentHref(row.symbol)}
            className="font-semibold text-accent hover:underline"
          >
            {row.symbol}
          </Link>
          {row.mine && (
            <span className="inline-flex text-accent" title={MINE_TEXT}>
              <StarIcon filled width={14} height={14} />
              <span className="sr-only">{MINE_TEXT}</span>
            </span>
          )}
          {isDailyOnly(row) && <Badge className="px-1.5 py-0 text-[0.7rem]">Cierre diario</Badge>}
          {stale !== null && (
            <span className="inline-flex text-warning" title={stale} data-testid="stale-price">
              <ClockIcon />
              <span className="sr-only">{stale}</span>
            </span>
          )}
        </div>
        <p className="max-w-28 truncate text-xs text-muted-foreground sm:max-w-48" title={row.name}>
          {row.name}
        </p>
      </th>
      {VIEW_COLUMNS[view].map((column) => (
        <Td key={column.id} numeric={column.numeric} className={column.className}>
          {column.cell(row)}
        </Td>
      ))}
    </Tr>
  );
});

export interface ResultsTableProps {
  rows: readonly ScreenerRow[];
  view: ScreenerView;
  /** La consulta de la URL: de ella salen el orden actual y los enlaces de las cabeceras. */
  query: ScreenerQuery;
  /** Zona horaria con la que se escriben los días de las filas con precio de una sesión anterior. */
  timeZone: string;
}

/**
 * La tabla de resultados de la vista elegida. El símbolo (con el nombre, la estrella de «mis
 * valores», «Cierre diario» y el aviso de precio de una sesión anterior) es la primera columna y
 * queda fija al desplazar la tabla; en el móvil el resto se desplaza dentro de la propia tabla, no de
 * la página. Las cabeceras ordenables son enlaces que cambian `orden` y `dir` en la URL.
 */
export const ResultsTable = memo(function ResultsTable({
  rows,
  view,
  query,
  timeZone,
}: ResultsTableProps) {
  const { sort } = query;
  return (
    <Card padding="none">
      <Table caption={`Resultados del filtro, vista ${VIEW_LABELS[view]}`}>
        <THead>
          <Tr>
            <SortableTh
              numeric={false}
              className={STICKY_HEAD}
              active={sort.field === 'symbol'}
              direction={sort.dir}
              href={sortHref(query, 'symbol')}
            >
              Símbolo
            </SortableTh>
            {VIEW_COLUMNS[view].map((column) =>
              column.sortKey ? (
                <SortableTh
                  key={column.id}
                  numeric={column.numeric}
                  title={column.title}
                  active={sort.field === column.sortKey}
                  direction={sort.dir}
                  href={sortHref(query, column.sortKey)}
                >
                  {column.label}
                </SortableTh>
              ) : (
                <Th key={column.id} numeric={column.numeric} title={column.title}>
                  {column.label}
                </Th>
              ),
            )}
          </Tr>
        </THead>
        <TBody>
          {rows.map((row) => (
            <ResultRow key={row.symbol} row={row} view={view} timeZone={timeZone} />
          ))}
        </TBody>
      </Table>
    </Card>
  );
});
