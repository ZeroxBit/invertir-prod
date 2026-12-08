'use client';

import type { RecommendationTrend } from '@invertir/shared';
import { Card } from '@/components/ui';
import { BarChart } from '@/components/ui/charts';
import { formatNumber } from '@/lib/format';
import { earningsAxisLabel, recommendationPoints, type EarningsRow } from './lib/earnings';

const eps = {
  formatValue: (value: number) => formatNumber(value, { decimals: 2 }),
  formatDetail: (value: number) => `${formatNumber(value, { decimals: 2 })} USD`,
};

/** BPA estimado frente a real (ajustado por los analistas), por trimestre, de antiguo a reciente. */
export function EpsChart({ rows }: { rows: readonly EarningsRow[] }) {
  const ordered = [...rows].reverse();
  return (
    <Card padding="sm" className="min-w-0 sm:p-4">
      <BarChart
        title="BPA estimado frente a real"
        categories={ordered.map(earningsAxisLabel)}
        series={[
          {
            key: 'estimate',
            label: 'BPA estimado',
            values: ordered.map((row) => row.epsEstimate),
            color: 'color-mix(in srgb, var(--muted-foreground) 70%, transparent)',
          },
          {
            key: 'actual',
            label: 'BPA real (analistas)',
            values: ordered.map((row) => row.epsActual),
            color: 'var(--accent)',
          },
        ]}
        unitLabel="USD por acción"
        {...eps}
      />
    </Card>
  );
}

/** Recomendaciones de los analistas por mes, en barras apiladas (de antiguo a reciente). */
export function RecommendationsChart({ trends }: { trends: readonly RecommendationTrend[] }) {
  const points = recommendationPoints(trends);
  const count = (value: number) => formatNumber(value, { decimals: 0 });
  return (
    <Card padding="sm" className="min-w-0 sm:p-4">
      <BarChart
        title="Recomendaciones de los analistas por mes"
        categories={points.map((point) => point.label)}
        stacked
        series={[
          {
            key: 'strongBuy',
            label: 'Compra fuerte',
            values: points.map((p) => p.strongBuy),
            color: 'var(--positive)',
          },
          {
            key: 'buy',
            label: 'Compra',
            values: points.map((p) => p.buy),
            color: 'color-mix(in srgb, var(--positive) 55%, transparent)',
          },
          {
            key: 'hold',
            label: 'Mantener',
            values: points.map((p) => p.hold),
            color: 'var(--muted-foreground)',
          },
          {
            key: 'sell',
            label: 'Venta',
            values: points.map((p) => p.sell),
            color: 'color-mix(in srgb, var(--negative) 55%, transparent)',
          },
          {
            key: 'strongSell',
            label: 'Venta fuerte',
            values: points.map((p) => p.strongSell),
            color: 'var(--negative)',
          },
        ]}
        unitLabel="Número de analistas"
        formatValue={count}
        formatDetail={count}
      />
    </Card>
  );
}
