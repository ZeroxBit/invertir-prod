'use client';

import {
  SCREENER_LIST_MAX,
  type ScreenerQuery,
  type ScreenerRangeKey,
  type ScreenerType,
  type SmaPosition,
} from '@invertir/shared';
import { useId, useRef, useState, type FormEvent } from 'react';
import { cx } from '@/components/ui';
import {
  activeFilterCount,
  draftFromQuery,
  draftToQuery,
  emptyDraft,
  isEmptyDraft,
  validateDraft,
  type FilterDraft,
} from '@/lib/screener/draft';
import { withoutFilters } from '@/lib/screener/href';
import { CheckList, RangeField, Segmented, type SegmentedOption } from './filter-controls';

const TYPE_OPTIONS: readonly SegmentedOption<'' | ScreenerType>[] = [
  { value: '', label: 'Todos' },
  { value: 'stock', label: 'Acciones' },
  { value: 'etf', label: 'ETF' },
];

const SMA_OPTIONS: readonly SegmentedOption<'' | SmaPosition>[] = [
  { value: '', label: 'Cualquiera' },
  { value: 'above', label: 'Por encima' },
  { value: 'below', label: 'Por debajo' },
];

/** Los campos de rango, en grupos con título. */
const RANGE_GROUPS: readonly { title: string; keys: readonly ScreenerRangeKey[] }[] = [
  { title: 'Fundamentales', keys: ['marketCap', 'pe', 'dividendYield'] },
  { title: 'Precio y técnico', keys: ['changePercent', 'rsi', 'distanceFromHigh', 'volume'] },
  { title: 'Rendimiento', keys: ['perf1m', 'perf3m', 'perf1y'] },
];

const SECONDARY_BUTTON =
  'inline-flex h-10 cursor-pointer items-center justify-center rounded-md border bg-surface px-4 text-sm font-medium hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50 sm:h-9';

export interface FilterPanelProps {
  /** La consulta de la URL: de ella sale el borrador inicial, y el orden y la vista que se conservan. */
  query: ScreenerQuery;
  /** Bolsas e industrias del universo; `null` si no se pudieron pedir. */
  options: { exchanges: string[]; industries: string[] } | null;
  /** Va a la consulta nueva (el padre navega a la URL). */
  onApply: (query: ScreenerQuery) => void;
  /** Se está navegando a una consulta. */
  pending: boolean;
}

/**
 * Panel de filtros: tipo, bolsa, industria, rangos, medias móviles y «Solo mis valores». Lo que se
 * escribe es un borrador: no cambia nada hasta pulsar «Aplicar» (que navega a la URL nueva, con el
 * orden y la vista de ahora). «Limpiar» quita todos los filtros. Pon `key` con los filtros de la URL
 * para que el borrador empiece de nuevo cuando cambian.
 */
export function FilterPanel({ query, options, onApply, pending }: FilterPanelProps) {
  const name = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<FilterDraft>(() => draftFromQuery(query));
  const errors = validateDraft(draft);

  const patch = (changes: Partial<FilterDraft>) =>
    setDraft((current) => ({ ...current, ...changes }));
  const setRange = (key: ScreenerRangeKey, bounds: { min: string; max: string }) =>
    setDraft((current) => ({ ...current, ranges: { ...current.ranges, [key]: bounds } }));

  function apply(event: FormEvent) {
    event.preventDefault();
    if (Object.keys(errors).length > 0) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    onApply(draftToQuery(draft, query));
  }

  function clear() {
    setDraft(emptyDraft());
    onApply(withoutFilters(query));
  }

  return (
    <form
      ref={formRef}
      onSubmit={apply}
      noValidate
      aria-label="Filtros"
      className="rounded-lg border bg-surface p-4"
    >
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-1">
        <Segmented
          legend="Tipo"
          name={`${name}-tipo`}
          value={draft.type}
          options={TYPE_OPTIONS}
          onChange={(type) => patch({ type })}
        />

        {(options?.exchanges.length || draft.exchanges.length) > 0 && (
          <CheckList
            legend="Bolsa"
            options={options?.exchanges ?? []}
            selected={draft.exchanges}
            onChange={(exchanges) => patch({ exchanges })}
            max={SCREENER_LIST_MAX}
            searchLabel="Buscar bolsa"
          />
        )}

        {(options?.industries.length || draft.industries.length) > 0 && (
          <CheckList
            legend="Industria"
            options={options?.industries ?? []}
            selected={draft.industries}
            onChange={(industries) => patch({ industries })}
            max={SCREENER_LIST_MAX}
            searchLabel="Buscar industria"
          />
        )}

        {RANGE_GROUPS.map((group) => (
          <div key={group.title} className="min-w-0 space-y-4">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {group.title}
            </h3>
            {group.keys.map((key) => (
              <RangeField
                key={key}
                rangeKey={key}
                min={draft.ranges[key].min}
                max={draft.ranges[key].max}
                error={errors[key]}
                onChange={(bounds) => setRange(key, bounds)}
              />
            ))}
          </div>
        ))}

        <div className="min-w-0 space-y-4">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Medias móviles
          </h3>
          <Segmented
            legend="Precio frente a la media de 50 sesiones"
            name={`${name}-sma50`}
            value={draft.sma50}
            options={SMA_OPTIONS}
            onChange={(sma50) => patch({ sma50 })}
          />
          <Segmented
            legend="Precio frente a la media de 200 sesiones"
            name={`${name}-sma200`}
            value={draft.sma200}
            options={SMA_OPTIONS}
            onChange={(sma200) => patch({ sma200 })}
          />
        </div>

        <label className="flex min-w-0 cursor-pointer items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={draft.mine}
            onChange={(event) => patch({ mine: event.target.checked })}
            className="size-4 shrink-0 accent-accent"
          />
          Solo mis valores
        </label>
      </div>

      <div className="mt-5 flex flex-wrap gap-2 border-t pt-4">
        <button
          type="submit"
          disabled={pending}
          className={cx(
            'inline-flex h-10 cursor-pointer items-center justify-center rounded-md bg-accent px-5 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:cursor-wait disabled:opacity-60 sm:h-9',
          )}
        >
          Aplicar
        </button>
        <button
          type="button"
          onClick={clear}
          disabled={pending || (isEmptyDraft(draft) && activeFilterCount(query) === 0)}
          className={SECONDARY_BUTTON}
        >
          Limpiar
        </button>
      </div>
    </form>
  );
}
