import { cx } from '@/components/ui';
import { formatPercent } from '@/lib/format';
import { getTrend, TREND_TEXT_CLASS } from '@/lib/trend';
import type { CompareLoadStatus } from './lib/compare-load';

/** Un símbolo comparado tal como lo muestra la leyenda. */
export interface CompareChip {
  symbol: string;
  /** Nombre del instrumento (si ya se conoce). */
  name?: string;
  status: CompareLoadStatus;
  /** % bajo el cursor (o el último), o `null` si no hay. */
  percent: number | null;
  /** Color de la serie. */
  color: string | undefined;
}

export interface CompareLegendProps {
  /** Símbolo principal (se muestra primero, con su % para poder comparar). */
  main: { symbol: string; percent: number | null; color: string };
  chips: readonly CompareChip[];
  onRemove: (symbol: string) => void;
}

/** Texto de cada estado que no es "con datos". */
export const COMPARE_STATUS_TEXT: Readonly<Record<Exclude<CompareLoadStatus, 'ready'>, string>> = {
  loading: 'Cargando…',
  'daily-only': 'Solo velas diarias',
  'no-data': 'Sin datos',
  error: 'No se pudo cargar',
};

function Percent({ value }: { value: number | null }) {
  const trend = getTrend(value);
  return (
    <span className={cx('tabular', TREND_TEXT_CLASS[trend])} data-trend={trend}>
      {value === null ? '—' : formatPercent(value)}
    </span>
  );
}

/**
 * Chips del modo comparación: el símbolo principal y cada símbolo comparado, con su color, su
 * cambio en % bajo el cursor (o el último) y un botón para quitarlo. Un símbolo sin datos no se
 * pinta y su chip explica por qué ("Solo velas diarias", "Sin datos").
 */
export function CompareLegend({ main, chips, onRemove }: CompareLegendProps) {
  const chip =
    'inline-flex max-w-full items-center gap-1.5 rounded-2xl border bg-surface py-0.5 pr-1 pl-2.5 text-xs';
  return (
    <ul aria-label="Símbolos comparados" className="flex flex-wrap gap-1.5">
      <li className={cx(chip, 'pr-2.5')} data-compare={main.symbol}>
        <span
          aria-hidden="true"
          style={{ backgroundColor: main.color }}
          className="size-2.5 shrink-0 rounded-full border"
        />
        <span className="font-medium">{main.symbol}</span>
        <span className="text-muted-foreground">principal</span>
        <Percent value={main.percent} />
      </li>
      {chips.map((item) => (
        <li key={item.symbol} className={chip} data-compare={item.symbol} data-status={item.status}>
          <span
            aria-hidden="true"
            data-color={item.color}
            style={{ backgroundColor: item.color ?? 'transparent' }}
            className="size-2.5 shrink-0 rounded-full border"
          />
          <span className="font-medium">{item.symbol}</span>
          {item.name && (
            <span className="max-w-[10rem] truncate text-muted-foreground">{item.name}</span>
          )}
          {item.status === 'ready' ? (
            <Percent value={item.percent} />
          ) : (
            <span className="text-warning">{COMPARE_STATUS_TEXT[item.status]}</span>
          )}
          <button
            type="button"
            aria-label={`Quitar ${item.symbol} de la comparación`}
            onClick={() => onRemove(item.symbol)}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-surface-muted hover:text-foreground"
          >
            <svg
              viewBox="0 0 16 16"
              width="12"
              height="12"
              aria-hidden="true"
              className="fill-none stroke-current"
              strokeWidth="1.6"
              strokeLinecap="round"
            >
              <path d="m4 4 8 8M12 4l-8 8" />
            </svg>
          </button>
        </li>
      ))}
    </ul>
  );
}
