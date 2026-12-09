import {
  getScreenerField,
  type ScreenerRow,
  type ScreenerSortKey,
  type ScreenerView,
} from '@invertir/shared';
import type { ReactNode } from 'react';
import { PriceChange, Sparkline, cx } from '@/components/ui';
import { NO_VALUE, formatPercent, formatVolume } from '@/lib/format';
import {
  capText,
  capTitle,
  distanceToAverage,
  priceText,
  ratioText,
  rsiZone,
  yieldText,
} from '@/lib/screener/format';

/** Nombre de cada vista, en las pestañas. */
export const VIEW_LABELS: Readonly<Record<ScreenerView, string>> = {
  resumen: 'Resumen',
  fundamentales: 'Fundamentales',
  tecnico: 'Técnico',
  rendimiento: 'Rendimiento',
};

/** Una columna de la tabla (la del símbolo va aparte: es siempre la primera y es fija). */
export interface Column {
  id: string;
  /** Texto de la cabecera. */
  label: string;
  /** Explicación de la cabecera, cuando el texto va abreviado. */
  title?: string;
  /** Campo por el que ordena la columna; sin él, no es ordenable. */
  sortKey?: ScreenerSortKey;
  /** Columna de cifras (a la derecha). */
  numeric: boolean;
  cell: (row: ScreenerRow) => ReactNode;
  /** Clases de las celdas de la columna. */
  className?: string;
}

/** «—» en gris, para lo que no tiene dato. */
export function Empty() {
  return <span className="text-muted-foreground">{NO_VALUE}</span>;
}

/** `value` formateado, o «—» si no hay dato. */
function orEmpty<T>(value: T | null, render: (value: T) => ReactNode): ReactNode {
  return value === null ? <Empty /> : render(value);
}

/** Cambio en porcentaje con color y texto para lectores de pantalla. */
function Change({ value }: { value: number | null }) {
  return value === null ? (
    <Empty />
  ) : (
    <PriceChange changePercent={value} show="percent" arrow={false} />
  );
}

const RSI_TEXT = {
  oversold: { label: 'Sobreventa', className: 'bg-positive/10 text-positive font-semibold' },
  overbought: { label: 'Sobrecompra', className: 'bg-negative/10 text-negative font-semibold' },
  normal: null,
} as const;

/** RSI con un decimal, resaltado por debajo de 30 (sobreventa) y por encima de 70 (sobrecompra). */
function Rsi({ value }: { value: number | null }) {
  const zone = rsiZone(value);
  if (zone === null) return <Empty />;
  const highlight = RSI_TEXT[zone];
  if (highlight === null) return <>{ratioText(value)}</>;
  return (
    <span
      className={cx('relative inline-block rounded px-1.5 py-0.5', highlight.className)}
      title={`${highlight.label} (RSI ${zone === 'oversold' ? 'por debajo de 30' : 'por encima de 70'})`}
    >
      {ratioText(value)}
      <span className="sr-only"> {highlight.label}</span>
    </span>
  );
}

/** Precio frente a una media: la insignia «Encima» o «Debajo» y la distancia en porcentaje. */
function VersusAverage({
  above,
  price,
  average,
}: {
  above: boolean | null;
  price: number | null;
  average: number | null;
}) {
  if (above === null) return <Empty />;
  const distance = distanceToAverage(price, average);
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      <span
        className={cx(
          'rounded-full border px-2 py-0.5 text-xs font-medium',
          above
            ? 'border-positive/30 bg-positive/10 text-positive'
            : 'border-negative/30 bg-negative/10 text-negative',
        )}
      >
        {above ? 'Encima' : 'Debajo'}
      </span>
      {distance !== null && (
        <span className="text-xs text-muted-foreground">
          {formatPercent(distance, { decimals: 1 })}
        </span>
      )}
    </span>
  );
}

/** Minigráfico de las últimas 30 sesiones, o «—» si no hay serie. */
function Trail({ values }: { values: number[] }) {
  return values.length < 2 ? <Empty /> : <Sparkline values={values} className="h-6 w-20" />;
}

const label = (key: ScreenerSortKey) => getScreenerField(key).label;

const price: Column = {
  id: 'price',
  label: label('price'),
  sortKey: 'price',
  numeric: true,
  cell: (row) => orEmpty(row.price, () => priceText(row)),
};
const changePercent: Column = {
  id: 'changePercent',
  label: 'Cambio %',
  title: label('changePercent'),
  sortKey: 'changePercent',
  numeric: true,
  cell: (row) => <Change value={row.changePercent} />,
};
const volume: Column = {
  id: 'volume',
  label: label('volume'),
  sortKey: 'volume',
  numeric: true,
  cell: (row) => orEmpty(row.volume, formatVolume),
};
const marketCap: Column = {
  id: 'marketCap',
  label: label('marketCap'),
  title: 'Capitalización de mercado, en dólares',
  sortKey: 'marketCap',
  numeric: true,
  cell: (row) =>
    orEmpty(row.marketCap, (value) => <span title={capTitle(value)}>{capText(value)}</span>),
};
const pe: Column = {
  id: 'pe',
  label: label('pe'),
  title: 'Precio / beneficio',
  sortKey: 'pe',
  numeric: true,
  cell: (row) => orEmpty(row.pe, ratioText),
};
const trail: Column = {
  id: 'sparkline',
  label: 'Últimas 30 sesiones',
  numeric: true,
  cell: (row) => <Trail values={row.sparkline} />,
};

/** Las columnas de cada vista, después del símbolo (que lleva también el nombre). */
export const VIEW_COLUMNS: Readonly<Record<ScreenerView, readonly Column[]>> = {
  resumen: [price, changePercent, volume, marketCap, pe, trail],
  fundamentales: [
    {
      id: 'industry',
      label: 'Industria',
      numeric: false,
      className: 'max-w-56 truncate',
      cell: (row) => orEmpty(row.industry, (value) => <span title={value}>{value}</span>),
    },
    marketCap,
    pe,
    {
      id: 'dividendYield',
      label: label('dividendYield'),
      sortKey: 'dividendYield',
      numeric: true,
      cell: (row) => orEmpty(row.dividendYield, yieldText),
    },
  ],
  tecnico: [
    price,
    {
      id: 'rsi',
      label: label('rsi'),
      title: 'Índice de fuerza relativa de 14 sesiones',
      sortKey: 'rsi',
      numeric: true,
      cell: (row) => <Rsi value={row.rsi} />,
    },
    {
      id: 'sma50',
      label: 'Frente a la media de 50',
      title: 'Precio frente a la media móvil de 50 sesiones',
      numeric: true,
      cell: (row) => <VersusAverage above={row.aboveSma50} price={row.price} average={row.sma50} />,
    },
    {
      id: 'sma200',
      label: 'Frente a la media de 200',
      title: 'Precio frente a la media móvil de 200 sesiones',
      numeric: true,
      cell: (row) => (
        <VersusAverage above={row.aboveSma200} price={row.price} average={row.sma200} />
      ),
    },
    {
      id: 'distanceFromHigh',
      label: label('distanceFromHigh'),
      title: 'Distancia del precio al máximo de las últimas 52 semanas',
      sortKey: 'distanceFromHigh',
      numeric: true,
      cell: (row) => orEmpty(row.distanceFromHigh, (value) => formatPercent(value)),
    },
  ],
  rendimiento: [
    {
      id: 'perf1m',
      label: label('perf1m'),
      sortKey: 'perf1m',
      numeric: true,
      cell: (row) => <Change value={row.perf1m} />,
    },
    {
      id: 'perf3m',
      label: label('perf3m'),
      sortKey: 'perf3m',
      numeric: true,
      cell: (row) => <Change value={row.perf3m} />,
    },
    {
      id: 'perf1y',
      label: label('perf1y'),
      sortKey: 'perf1y',
      numeric: true,
      cell: (row) => <Change value={row.perf1y} />,
    },
    trail,
  ],
};
