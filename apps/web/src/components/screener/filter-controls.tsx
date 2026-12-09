'use client';

import { getScreenerRangeField, type ScreenerRangeKey } from '@invertir/shared';
import { useId, useMemo, useState } from 'react';
import { cx } from '@/components/ui';

const FIELD =
  'h-10 w-full min-w-0 rounded-md border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground aria-[invalid=true]:border-negative sm:h-9 sm:text-sm';

const LEGEND = 'text-sm font-medium text-foreground';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

/** Opciones excluyentes como botones de opción con aspecto de píldoras (Tipo, medias móviles). */
export function Segmented<T extends string>({
  legend,
  name,
  value,
  options,
  onChange,
}: {
  legend: string;
  name: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className={LEGEND}>{legend}</legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className={cx(
              'relative inline-flex cursor-pointer items-center rounded-full border bg-surface px-3 py-1 text-sm whitespace-nowrap',
              'hover:bg-surface-muted has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-accent-foreground',
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Más valores que estos y la lista lleva un buscador. */
export const SEARCH_FROM = 10;

/**
 * Lista de casillas (bolsas, industrias). Enseña también lo marcado que ya no esté entre las
 * opciones (una URL antigua), para poder desmarcarlo. Con más de {@link SEARCH_FROM} opciones lleva un
 * buscador, y con `max` marcados las demás casillas se desactivan.
 */
export function CheckList({
  legend,
  options,
  selected,
  onChange,
  max,
  searchLabel,
}: {
  legend: string;
  options: readonly string[];
  selected: readonly string[];
  onChange: (selected: string[]) => void;
  max: number;
  searchLabel: string;
}) {
  const searchId = useId();
  const [search, setSearch] = useState('');
  const all = useMemo(
    () => [...options, ...selected.filter((value) => !options.includes(value))],
    [options, selected],
  );
  const searchable = all.length > SEARCH_FROM;
  const needle = search.trim().toLowerCase();
  const visible = needle === '' ? all : all.filter((value) => value.toLowerCase().includes(needle));
  const full = selected.length >= max;

  function toggle(value: string, checked: boolean) {
    onChange(checked ? [...selected, value] : selected.filter((item) => item !== value));
  }

  return (
    <fieldset className="min-w-0">
      <legend className={LEGEND}>
        {legend}
        {selected.length > 0 && (
          <span className="ml-1.5 font-normal text-muted-foreground">
            ({selected.length} {selected.length === 1 ? 'marcada' : 'marcadas'})
          </span>
        )}
      </legend>
      {searchable && (
        <>
          <label htmlFor={searchId} className="sr-only">
            {searchLabel}
          </label>
          <input
            id={searchId}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={searchLabel}
            autoComplete="off"
            className={cx(FIELD, 'mt-1.5')}
          />
        </>
      )}
      <ul className="mt-1.5 max-h-52 space-y-0.5 overflow-y-auto rounded-md border bg-surface p-1.5">
        {visible.map((value) => {
          const checked = selected.includes(value);
          return (
            <li key={value}>
              <label
                className={cx(
                  'flex cursor-pointer items-start gap-2 rounded px-1.5 py-1 text-sm hover:bg-surface-muted',
                  !checked && full && 'cursor-not-allowed opacity-50 hover:bg-transparent',
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && full}
                  onChange={(event) => toggle(value, event.target.checked)}
                  className="mt-0.5 size-4 shrink-0 accent-accent"
                />
                <span className="min-w-0 break-words">{value}</span>
              </label>
            </li>
          );
        })}
        {visible.length === 0 && (
          <li className="px-1.5 py-1 text-sm text-muted-foreground">
            Nada coincide con la búsqueda.
          </li>
        )}
      </ul>
      {full && (
        <p className="mt-1 text-xs text-muted-foreground">
          Máximo {max} a la vez: desmarca alguna para elegir otra.
        </p>
      )}
    </fieldset>
  );
}

/** Ayuda de un campo de rango, si la tiene. */
const RANGE_HINTS: Partial<Record<ScreenerRangeKey, string>> = {
  marketCap: 'En millones de USD: 10,000 = 10 mil M.',
  distanceFromHigh: 'Siempre es 0 o negativo: −5 = a menos del 5 % del máximo.',
};

/**
 * Rango con mínimo y máximo (números, en las unidades de la URL: `urlUnitLabel` del registro de
 * `@invertir/shared`). Un extremo vacío es «sin límite».
 */
export function RangeField({
  rangeKey,
  min,
  max,
  error,
  onChange,
}: {
  rangeKey: ScreenerRangeKey;
  min: string;
  max: string;
  error?: string;
  onChange: (bounds: { min: string; max: string }) => void;
}) {
  const { label, urlUnitLabel } = getScreenerRangeField(rangeKey);
  const errorId = useId();
  const hint = RANGE_HINTS[rangeKey];

  const input = (side: 'min' | 'max', value: string) => (
    <label className="min-w-0">
      <span className="sr-only">
        {label}, {side === 'min' ? 'mínimo' : 'máximo'}
      </span>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        value={value}
        placeholder={side === 'min' ? 'Mín.' : 'Máx.'}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => onChange({ min, max, [side]: event.target.value })}
        className={cx(FIELD, 'tabular')}
      />
    </label>
  );

  return (
    <fieldset className="min-w-0">
      <legend className={LEGEND}>
        {label}
        {urlUnitLabel !== '' && (
          <span className="ml-1.5 font-normal text-muted-foreground">({urlUnitLabel})</span>
        )}
      </legend>
      <div className="mt-1.5 grid grid-cols-2 gap-2">
        {input('min', min)}
        {input('max', max)}
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-negative">
          {error}
        </p>
      )}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </fieldset>
  );
}
