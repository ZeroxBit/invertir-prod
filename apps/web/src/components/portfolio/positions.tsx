'use client';

import type { PortfolioCurrency, PortfolioPosition } from '@invertir/shared';
import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import { instrumentTypeLabel } from '@/components/search/type-label';
import { Badge, Card, FlashOnChange, Table, TBody, Td, Th, THead, Tr, cx } from '@/components/ui';
import { instrumentHref } from '@/lib/links';
import { QuoteTime } from '@/lib/quote-time';
import { formatDecimalText } from '@/lib/decimal';
import {
  NO_DATA,
  formatFractionPercent,
  formatLocalPrice,
  formatMoney,
  missingReason,
} from '@/lib/portfolio/format';
import { Gain } from './gain';
import { InfoTip } from './info-tip';

/** Columnas por las que se puede ordenar. */
export type PositionSortKey =
  | 'symbol'
  | 'quantity'
  | 'averageCost'
  | 'price'
  | 'value'
  | 'dayGain'
  | 'unrealizedGain'
  | 'weight';

export type SortDirection = 'asc' | 'desc';

export const POSITION_SORT_LABELS: Readonly<Record<PositionSortKey, string>> = {
  symbol: 'Instrumento',
  quantity: 'Cantidad',
  averageCost: 'Costo promedio',
  price: 'Precio',
  value: 'Valor',
  dayGain: 'Ganancia del día',
  unrealizedGain: 'No realizada',
  weight: 'Peso',
};

function sortValue(position: PortfolioPosition, key: PositionSortKey): number | string | null {
  switch (key) {
    case 'symbol':
      return position.instrument.symbol;
    case 'quantity': {
      const quantity = Number(position.quantity);
      return Number.isFinite(quantity) ? quantity : null;
    }
    case 'averageCost':
      return position.averageCost;
    case 'price':
      return position.price;
    case 'value':
      return position.value.base;
    case 'dayGain':
      return position.dayGain.base;
    case 'unrealizedGain':
      return position.unrealizedGain.base;
    case 'weight':
      return position.weight;
  }
}

/**
 * Ordena las posiciones por una columna. Lo que no tiene dato va SIEMPRE al final (en cualquier
 * dirección), y el empate se rompe por símbolo para que el orden sea estable.
 */
export function sortPositions(
  positions: readonly PortfolioPosition[],
  key: PositionSortKey,
  direction: SortDirection,
): PortfolioPosition[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...positions].sort((a, b) => {
    const left = sortValue(a, key);
    const right = sortValue(b, key);
    const bySymbol = a.instrument.symbol.localeCompare(b.instrument.symbol);
    if (left === null && right === null) return bySymbol;
    if (left === null) return 1;
    if (right === null) return -1;
    const order =
      typeof left === 'string' && typeof right === 'string'
        ? left.localeCompare(right)
        : (left as number) - (right as number);
    return order !== 0 ? sign * order : bySymbol;
  });
}

/** Dirección con la que se empieza al elegir una columna: texto de A a Z y cifras de mayor a menor. */
const firstDirection = (key: PositionSortKey): SortDirection => (key === 'symbol' ? 'asc' : 'desc');

interface SortState {
  key: PositionSortKey;
  direction: SortDirection;
}

function SortHeader({
  column,
  sort,
  onSort,
  numeric = true,
  children,
}: {
  column: PositionSortKey;
  sort: SortState;
  onSort: (key: PositionSortKey) => void;
  numeric?: boolean;
  children: string;
}) {
  const active = sort.key === column;
  return (
    <Th
      numeric={numeric}
      aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cx(
          'inline-flex cursor-pointer items-center gap-1 rounded text-xs font-medium whitespace-nowrap hover:text-foreground',
          active ? 'text-foreground' : 'text-muted-foreground',
        )}
      >
        {children}
        <span aria-hidden="true" className="w-2.5 text-[0.65rem]">
          {active ? (sort.direction === 'asc' ? '▲' : '▼') : ''}
        </span>
      </button>
    </Th>
  );
}

/** "Sin dato" con el motivo, accesible. */
function Missing({ position }: { position: PortfolioPosition }) {
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      {NO_DATA}
      <InfoTip term="Sin dato" align="end">
        {missingReason(position.warnings)}
      </InfoTip>
    </span>
  );
}

function ValueText({
  position,
  currency,
}: {
  position: PortfolioPosition;
  currency: PortfolioCurrency;
}) {
  return position.value.base === null ? (
    <Missing position={position} />
  ) : (
    <>{formatMoney(position.value.base, currency)}</>
  );
}

function PriceCell({ position }: { position: PortfolioPosition }) {
  const { price, instrument } = position;
  if (price === null) return <span className="text-muted-foreground">{NO_DATA}</span>;
  return (
    <FlashOnChange value={price}>
      <span>{formatLocalPrice(price, instrument.currency)}</span>
    </FlashOnChange>
  );
}

function PositionRow({
  position,
  currency,
}: {
  position: PortfolioPosition;
  currency: PortfolioCurrency;
}) {
  const { instrument } = position;
  return (
    <Tr hoverable data-symbol={instrument.symbol}>
      <Td>
        <div className="min-w-0">
          <Link
            href={instrumentHref(instrument.symbol)}
            className="font-semibold text-accent hover:underline"
          >
            {instrument.symbol}
          </Link>
          <p className="max-w-48 truncate text-xs text-muted-foreground" title={instrument.name}>
            {instrument.name}
          </p>
        </div>
      </Td>
      <Td numeric>{formatDecimalText(position.quantity)}</Td>
      <Td numeric>{formatLocalPrice(position.averageCost, instrument.currency)}</Td>
      <Td numeric>
        <PriceCell position={position} />
      </Td>
      <Td numeric className="font-medium">
        <ValueText position={position} currency={currency} />
      </Td>
      <Td numeric>
        <Gain
          value={position.dayGain.base}
          percent={position.dayGainPercent}
          currency={currency}
          stack
        />
      </Td>
      <Td numeric>
        <Gain
          value={position.unrealizedGain.base}
          percent={position.unrealizedGainPercent}
          currency={currency}
          stack
        />
      </Td>
      <Td numeric>{formatFractionPercent(position.weight, { decimals: 1 })}</Td>
    </Tr>
  );
}

function PositionCard({
  position,
  currency,
}: {
  position: PortfolioPosition;
  currency: PortfolioCurrency;
}) {
  const { instrument } = position;
  return (
    <Card
      as="li"
      padding="sm"
      className="@container min-w-0 space-y-2"
      data-symbol={instrument.symbol}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <Link
              href={instrumentHref(instrument.symbol)}
              className="font-semibold text-accent hover:underline"
            >
              {instrument.symbol}
            </Link>
            <Badge>{instrumentTypeLabel(instrument.type)}</Badge>
          </p>
          <p className="truncate text-xs text-muted-foreground">{instrument.name}</p>
        </div>
        <div className="tabular text-right">
          <p className="font-semibold">
            <ValueText position={position} currency={currency} />
          </p>
          <p className="text-xs text-muted-foreground">
            {position.weight === null
              ? 'Peso: Sin dato'
              : `${formatFractionPercent(position.weight, { decimals: 1 })} del total`}
          </p>
        </div>
      </div>
      {/*
        Las ganancias (importe y porcentaje) ocupan más: una columna si la tarjeta es estrecha y
        dos desde 416 px de ancho de la tarjeta (no de la pantalla: con dos tarjetas por fila, una
        pantalla de 640 px da tarjetas de solo 290 px).
      */}
      <dl className="grid grid-cols-1 gap-y-1.5 text-sm @min-[26rem]:grid-cols-2 @min-[26rem]:gap-x-4">
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Ganancia del día</dt>
          <dd>
            <Gain
              value={position.dayGain.base}
              percent={position.dayGainPercent}
              currency={currency}
              wrap
            />
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">No realizada</dt>
          <dd>
            <Gain
              value={position.unrealizedGain.base}
              percent={position.unrealizedGainPercent}
              currency={currency}
              wrap
            />
          </dd>
        </div>
      </dl>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
        <div className="min-w-0 break-words">
          <dt className="text-xs text-muted-foreground">Cantidad</dt>
          <dd className="tabular">{formatDecimalText(position.quantity)}</dd>
        </div>
        <div className="min-w-0 break-words">
          <dt className="text-xs text-muted-foreground">Costo promedio</dt>
          <dd className="tabular">{formatLocalPrice(position.averageCost, instrument.currency)}</dd>
        </div>
        <div className="min-w-0 break-words">
          <dt className="text-xs text-muted-foreground">Precio</dt>
          <dd className="tabular">
            <PriceCell position={position} />
          </dd>
        </div>
        {position.priceAt && (
          <div className="min-w-0 break-words">
            <dt className="text-xs text-muted-foreground">Cotización</dt>
            <dd className="text-xs text-muted-foreground">
              <QuoteTime iso={position.priceAt} symbol={instrument.symbol} type={instrument.type} />
            </dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

/**
 * Posiciones abiertas, ordenables. Desde 1200 px de pantalla es una tabla; por debajo, una lista de
 * tarjetas (una por fila en el móvil, dos desde 640 px, en el mismo orden de lectura que la
 * ordenación) con un selector para ordenar. Precio y costo promedio van en la divisa del
 * instrumento y el resto en la base.
 *
 * Por qué 1200 px y no los 768 px de `md`: la tabla necesita unos 1,110 px con los importes más
 * anchos (por ejemplo `-MXN 124,063.59` y `49,724.00 GBX`, con la ganancia y su porcentaje apilados)
 * y el contenido de la página mide la pantalla menos 48 px (y 1,232 px como mucho). Con menos
 * ancho, las columnas de ganancias, las más importantes, quedaban fuera de la vista. Si cambian las
 * columnas o su relleno, hay que volver a medir y mover el punto de cambio de los tres sitios.
 */
export function PositionsSection({
  positions,
  currency,
}: {
  positions: readonly PortfolioPosition[];
  currency: PortfolioCurrency;
}) {
  const selectId = useId();
  const [sort, setSort] = useState<SortState>({ key: 'value', direction: 'desc' });
  const sorted = useMemo(
    () => sortPositions(positions, sort.key, sort.direction),
    [positions, sort],
  );

  function handleSort(key: PositionSortKey) {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: firstDirection(key) },
    );
  }

  if (positions.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="no-positions">
        No tienes posiciones abiertas.
      </p>
    );
  }

  const header = { sort, onSort: handleSort };
  return (
    <div className="space-y-3">
      {/* Con tarjetas (por debajo de 1200 px): se ordena con un selector. */}
      <div className="flex items-center gap-2 min-[1200px]:hidden">
        <label htmlFor={selectId} className="text-sm text-muted-foreground">
          Ordenar por
        </label>
        <select
          id={selectId}
          value={sort.key}
          onChange={(event) => {
            const key = event.target.value as PositionSortKey;
            setSort({ key, direction: firstDirection(key) });
          }}
          className="h-9 rounded-md border bg-surface-muted px-2 text-sm"
        >
          {(Object.keys(POSITION_SORT_LABELS) as PositionSortKey[]).map((key) => (
            <option key={key} value={key}>
              {POSITION_SORT_LABELS[key]}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => handleSort(sort.key)}
          aria-label={
            sort.direction === 'asc'
              ? 'Orden ascendente, cambiar a descendente'
              : 'Orden descendente, cambiar a ascendente'
          }
          className="h-9 cursor-pointer rounded-md border px-3 text-sm"
        >
          {sort.direction === 'asc' ? '▲' : '▼'}
        </button>
      </div>

      <ul
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 min-[1200px]:hidden"
        aria-label="Posiciones"
      >
        {sorted.map((position) => (
          <PositionCard key={position.instrument.symbol} position={position} currency={currency} />
        ))}
      </ul>

      <Card padding="none" className="hidden min-[1200px]:block">
        <Table caption="Posiciones abiertas" className="[&_td]:px-2.5 [&_th]:px-2.5">
          <THead>
            <Tr>
              <SortHeader column="symbol" numeric={false} {...header}>
                Instrumento
              </SortHeader>
              <SortHeader column="quantity" {...header}>
                Cantidad
              </SortHeader>
              <SortHeader column="averageCost" {...header}>
                Costo promedio
              </SortHeader>
              <SortHeader column="price" {...header}>
                Precio
              </SortHeader>
              <SortHeader column="value" {...header}>
                Valor
              </SortHeader>
              <SortHeader column="dayGain" {...header}>
                Ganancia del día
              </SortHeader>
              <SortHeader column="unrealizedGain" {...header}>
                No realizada
              </SortHeader>
              <SortHeader column="weight" {...header}>
                Peso
              </SortHeader>
            </Tr>
          </THead>
          <TBody>
            {sorted.map((position) => (
              <PositionRow
                key={position.instrument.symbol}
                position={position}
                currency={currency}
              />
            ))}
          </TBody>
        </Table>
      </Card>
      <p className="text-xs text-muted-foreground">
        Precio y costo promedio, en la divisa de cada instrumento; el resto, en {currency}.
      </p>
    </div>
  );
}
