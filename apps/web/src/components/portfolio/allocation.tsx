'use client';

import type { AllocationSlice, PortfolioAllocation, PortfolioCurrency } from '@invertir/shared';
import { useId, useState } from 'react';
import { Card, cx } from '@/components/ui';
import { formatFractionPercent, formatMoney } from '@/lib/portfolio/format';

/** Máximo de filas visibles: a partir de ahí lo demás se junta en "Otros". */
export const MAX_ALLOCATION_ROWS = 8;

/**
 * Deja como mucho {@link MAX_ALLOCATION_ROWS} porciones: si hay más, las 7 mayores y una última
 * "Otros" que suma el resto. (Las porciones llegan de la mayor a la menor.)
 */
export function groupSlices(slices: readonly AllocationSlice[]): AllocationSlice[] {
  const positive = slices.filter((slice) => slice.value > 0 || slice.weight > 0);
  if (positive.length <= MAX_ALLOCATION_ROWS) return [...positive];
  const head = positive.slice(0, MAX_ALLOCATION_ROWS - 1);
  const rest = positive.slice(MAX_ALLOCATION_ROWS - 1);
  return [
    ...head,
    {
      key: '__otros__',
      label: `Otros (${rest.length})`,
      value: rest.reduce((sum, slice) => sum + slice.value, 0),
      weight: rest.reduce((sum, slice) => sum + slice.weight, 0),
    },
  ];
}

type Dimension = 'byInstrument' | 'byType' | 'byIndustry' | 'byCurrency';

const DIMENSIONS: ReadonlyArray<{ id: Dimension; label: string }> = [
  { id: 'byInstrument', label: 'Por activo' },
  { id: 'byType', label: 'Por tipo' },
  { id: 'byIndustry', label: 'Por industria' },
  { id: 'byCurrency', label: 'Por divisa' },
];

/**
 * Distribución del valor del portafolio con barras horizontales y porcentaje: por activo, tipo,
 * industria o divisa (se elige una a la vez). El porcentaje se escribe siempre, no solo la barra.
 */
export function AllocationSection({
  allocation,
  currency,
}: {
  allocation: PortfolioAllocation;
  currency: PortfolioCurrency;
}) {
  const name = useId();
  const [dimension, setDimension] = useState<Dimension>('byInstrument');
  const rows = groupSlices(allocation[dimension]);

  return (
    <Card className="space-y-4" data-testid="allocation">
      <fieldset className="min-w-0 border-0 p-0">
        <legend className="sr-only">Agrupar la distribución</legend>
        <div className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border bg-surface-muted p-1">
          {DIMENSIONS.map(({ id, label }) => (
            <label
              key={id}
              className={cx(
                'flex h-8 cursor-pointer items-center rounded-md px-3 text-sm font-medium text-muted-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent',
                dimension === id && 'bg-surface text-foreground shadow-sm',
              )}
            >
              <input
                type="radio"
                name={name}
                value={id}
                checked={dimension === id}
                onChange={() => setDimension(id)}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin datos para mostrar la distribución.</p>
      ) : (
        <ul className="space-y-2.5" aria-label="Distribución del valor">
          {rows.map((slice) => (
            <li key={slice.key} data-testid="allocation-row">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-medium">{slice.label}</span>
                <span className="tabular shrink-0">
                  <span className="font-medium">
                    {formatFractionPercent(slice.weight, { decimals: 1 })}
                  </span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {formatMoney(slice.value, currency)}
                  </span>
                </span>
              </div>
              <div
                className="mt-1 h-2 overflow-hidden rounded-full bg-surface-muted"
                role="presentation"
              >
                <div
                  className="h-full min-w-0.5 rounded-full bg-accent"
                  style={{ width: `${Math.min(100, Math.max(0, slice.weight * 100))}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
