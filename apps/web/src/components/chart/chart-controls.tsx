import { TIMEFRAMES, type Timeframe } from '@invertir/shared';
import { useId, type ReactNode } from 'react';
import { cx } from '@/components/ui';
import {
  CHART_TYPES,
  CHART_TYPE_LABELS,
  INTERVAL_LABELS,
  INTERVAL_NAMES,
  type ChartType,
} from './lib/options';
import { RANGES, isIntervalAvailable, type RangeId } from './lib/ranges';

/** Explicación de los intervalos intradía deshabilitados. */
export const DAILY_ONLY_HINT = 'Solo hay datos diarios para este instrumento';

interface OptionButtonProps {
  label: string;
  /** Nombre accesible si el texto corto es ambiguo (`1m` es un minuto y `1M` un mes). */
  name?: string;
  pressed: boolean;
  disabled?: boolean;
  title?: string;
  describedBy?: string;
  onClick: () => void;
}

/** Botón de un grupo de opciones: `aria-pressed` marca la elegida. */
function OptionButton({
  label,
  name,
  pressed,
  disabled,
  title,
  describedBy,
  onClick,
}: OptionButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={name}
      aria-describedby={disabled ? describedBy : undefined}
      title={title ?? name}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'tabular inline-flex h-9 min-w-9 items-center justify-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors sm:h-8',
        pressed
          ? 'bg-accent text-accent-foreground'
          : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground',
        disabled &&
          'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-muted-foreground',
      )}
    >
      {label}
    </button>
  );
}

function ControlGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1">
      {children}
    </div>
  );
}

export interface ChartTypeSelectorProps {
  value: ChartType;
  onChange: (type: ChartType) => void;
  /** Bloqueado (al comparar símbolos el gráfico es de líneas): no se puede cambiar. */
  locked?: boolean;
}

/** Selector del tipo de gráfico: velas, barras, línea, área y Heikin-Ashi. */
export function ChartTypeSelector({ value, onChange, locked = false }: ChartTypeSelectorProps) {
  return (
    <ControlGroup label="Tipo de gráfico">
      {CHART_TYPES.map((type) => (
        <OptionButton
          key={type}
          label={CHART_TYPE_LABELS[type]}
          pressed={value === type}
          disabled={locked}
          title={locked ? 'Al comparar símbolos el gráfico es de líneas' : undefined}
          onClick={() => onChange(type)}
        />
      ))}
    </ControlGroup>
  );
}

export interface IntervalSelectorProps {
  value: Timeframe;
  /** Si el instrumento tiene velas intradía; si no, solo quedan 1D, 1S y 1M. */
  intraday: boolean;
  onChange: (interval: Timeframe) => void;
}

/**
 * Selector del intervalo de las velas. Sin intradía, los intervalos de minutos y horas quedan
 * deshabilitados y una nota visible (enlazada con `aria-describedby`) explica por qué.
 */
export function IntervalSelector({ value, intraday, onChange }: IntervalSelectorProps) {
  const hintId = useId();
  return (
    <div className="space-y-1">
      <ControlGroup label="Intervalo de las velas">
        {TIMEFRAMES.map((interval) => {
          const available = isIntervalAvailable(interval, intraday);
          return (
            <OptionButton
              key={interval}
              label={INTERVAL_LABELS[interval]}
              name={INTERVAL_NAMES[interval]}
              pressed={value === interval}
              disabled={!available}
              title={available ? INTERVAL_NAMES[interval] : DAILY_ONLY_HINT}
              describedBy={hintId}
              onClick={() => onChange(interval)}
            />
          );
        })}
      </ControlGroup>
      {!intraday && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {DAILY_ONLY_HINT}
        </p>
      )}
    </div>
  );
}

export interface RangeSelectorProps {
  /** Rango activo, o `null` si se eligió un intervalo que no encaja en ninguno. */
  value: RangeId | null;
  ranges: readonly RangeId[];
  onChange: (range: RangeId) => void;
}

/** Rangos rápidos (1D, 5D, 1M…): cada uno fija un intervalo y el inicio del periodo. */
export function RangeSelector({ value, ranges, onChange }: RangeSelectorProps) {
  return (
    <ControlGroup label="Rango de tiempo">
      {ranges.map((range) => (
        <OptionButton
          key={range}
          label={RANGES[range].label}
          name={RANGES[range].name}
          pressed={value === range}
          onClick={() => onChange(range)}
        />
      ))}
    </ControlGroup>
  );
}
