'use client';

import type { PeriodType, RatiosHistoryPoint } from '@invertir/shared';
import { Card } from '@/components/ui';
import { LineChart, type ChartSeries } from '@/components/ui/charts';
import { formatFraction, periodShortLabel } from './lib/format';
import { hasAnyValue } from './lib/statements';
import { formatNumber } from '@/lib/format';

export interface RatioHistoryChartsProps {
  /** Ratios por periodo, del más reciente al más antiguo (como llegan de la API). */
  points: readonly RatiosHistoryPoint[];
  periodType: PeriodType;
}

const withData = (series: ChartSeries[]) => series.filter((item) => hasAnyValue(item.values));

const percent = {
  formatValue: (value: number) => formatFraction(value, { decimals: 0 }),
  formatDetail: (value: number) => formatFraction(value),
};

/**
 * Gráficos de la evolución de los ratios (de antiguo a reciente): márgenes, ROE y ROA, y deuda /
 * capital contable. Un ratio que no existe (la deuda en un banco) no se dibuja.
 */
export function RatioHistoryCharts({ points, periodType }: RatioHistoryChartsProps) {
  const ordered = [...points].reverse();
  const categories = ordered.map((point) =>
    periodShortLabel(point.fiscalYear, point.fiscalPeriod, periodType),
  );
  const pick = (key: keyof RatiosHistoryPoint) =>
    ordered.map((point) => {
      const value = point[key];
      return typeof value === 'number' ? value : null;
    });

  const margins = withData([
    { key: 'gross', label: 'Margen bruto', values: pick('grossMargin'), color: 'var(--accent)' },
    {
      key: 'operating',
      label: 'Margen operativo',
      values: pick('operatingMargin'),
      color: 'var(--warning)',
    },
    { key: 'net', label: 'Margen neto', values: pick('netMargin'), color: 'var(--positive)' },
  ]);
  const returns = withData([
    { key: 'roe', label: 'ROE', values: pick('roe'), color: 'var(--accent)' },
    { key: 'roa', label: 'ROA', values: pick('roa'), color: 'var(--positive)' },
  ]);
  const debt = withData([
    {
      key: 'debt',
      label: 'Deuda / capital contable',
      values: pick('debtToEquity'),
      color: 'var(--warning)',
    },
  ]);

  const charts = [
    margins.length > 0 && (
      <LineChart
        key="margins"
        title="Márgenes"
        categories={categories}
        series={margins}
        {...percent}
      />
    ),
    returns.length > 0 && (
      <LineChart
        key="returns"
        title="ROE y ROA"
        categories={categories}
        series={returns}
        {...percent}
      />
    ),
    debt.length > 0 && (
      <LineChart
        key="debt"
        title="Deuda / capital contable"
        categories={categories}
        series={debt}
        formatValue={(value) => formatNumber(value, { decimals: 1 })}
        formatDetail={(value) => formatNumber(value, { decimals: 2 })}
        unitLabel="Veces"
      />
    ),
  ].filter(Boolean);

  if (charts.length === 0) return null;
  return (
    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3" data-charts="ratios">
      {charts.map((chart, index) => (
        <Card key={index} padding="sm" className="min-w-0 sm:p-4">
          {chart}
        </Card>
      ))}
    </div>
  );
}
