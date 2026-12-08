'use client';

import type {
  FinancialStatementRow,
  PeriodType,
  RatiosHistoryPoint,
  StatementType,
} from '@invertir/shared';
import { Card } from '@/components/ui';
import { BarChart, LineChart, type ChartSeries } from '@/components/ui/charts';
import { formatFraction, formatMillionsAxis, formatMillionsDetail } from './lib/format';
import {
  balanceSeries,
  millionsDecimalsFor,
  cashflowSeries,
  chartPeriods,
  hasAnyValue,
  incomeSeries,
  marginSeries,
} from './lib/statements';

export interface StatementChartsProps {
  statement: StatementType;
  periodType: PeriodType;
  /** Periodos como llegan de la API (del más reciente al más antiguo); el gráfico los invierte. */
  rows: readonly FinancialStatementRow[];
  currency: string;
  /**
   * Ratios por periodo (`GET /ratios/history`, como llegan de la API) para el gráfico de márgenes
   * del estado de resultados. Sin ellos (la petición falló) no se dibuja ese gráfico: no se
   * calculan con las filas de la tabla para que Ratios y Finanzas cuenten lo mismo.
   */
  ratiosHistory?: readonly RatiosHistoryPoint[] | null;
}

/** Series con datos: una serie sin ningún valor no se dibuja ni sale en la leyenda. */
const withData = (series: ChartSeries[]) => series.filter((item) => hasAnyValue(item.values));

const percentFormats = {
  formatValue: (value: number) => formatFraction(value, { decimals: 0 }),
  formatDetail: (value: number) => formatFraction(value),
};

/**
 * Gráficos de un estado financiero, con los mismos datos que su tabla (de antiguo a reciente):
 * ingresos y utilidad neta con los márgenes; activos, pasivos y capital contable; o flujo operativo
 * y flujo de caja libre.
 */
export function StatementCharts({
  statement,
  periodType,
  rows,
  currency,
  ratiosHistory,
}: StatementChartsProps) {
  const { categories, rows: ordered } = chartPeriods(rows, periodType);
  const unit = `Millones de ${currency}`;
  // Los mismos decimales que la tabla del estado.
  const decimals = millionsDecimalsFor(rows, statement);
  const amountFormats = {
    formatValue: formatMillionsAxis,
    formatDetail: (value: number) => formatMillionsDetail(value, decimals),
  };

  let charts: Array<{ key: string; node: React.ReactNode }> = [];
  if (statement === 'income') {
    const data = incomeSeries(ordered);
    const marginData = marginSeries(ordered, ratiosHistory ?? []);
    const money = withData([
      { key: 'revenue', label: 'Ingresos', values: data.revenue, color: 'var(--accent)' },
      {
        key: 'netIncome',
        label: 'Utilidad neta',
        values: data.netIncome,
        color: 'var(--positive)',
      },
    ]);
    const margins = withData([
      {
        key: 'gross',
        label: 'Margen bruto',
        values: marginData.grossMargin,
        color: 'var(--accent)',
      },
      {
        key: 'operating',
        label: 'Margen operativo',
        values: marginData.operatingMargin,
        color: 'var(--warning)',
      },
      { key: 'net', label: 'Margen neto', values: marginData.netMargin, color: 'var(--positive)' },
    ]);
    charts = [
      money.length > 0 && {
        key: 'money',
        node: (
          <BarChart
            title="Ingresos y utilidad neta"
            categories={categories}
            series={money}
            unitLabel={unit}
            {...amountFormats}
          />
        ),
      },
      margins.length > 0 && {
        key: 'margins',
        node: (
          <LineChart
            title="Márgenes"
            categories={categories}
            series={margins}
            {...percentFormats}
          />
        ),
      },
    ].filter(Boolean) as typeof charts;
  } else if (statement === 'balance') {
    const data = balanceSeries(ordered);
    const series = withData([
      { key: 'assets', label: 'Activos totales', values: data.totalAssets, color: 'var(--accent)' },
      {
        key: 'liabilities',
        label: 'Pasivos totales',
        values: data.totalLiabilities,
        color: 'var(--warning)',
      },
      { key: 'equity', label: 'Capital contable', values: data.equity, color: 'var(--positive)' },
    ]);
    if (series.length > 0) {
      charts = [
        {
          key: 'balance',
          node: (
            <BarChart
              title="Activos, pasivos y capital contable"
              categories={categories}
              series={series}
              unitLabel={unit}
              {...amountFormats}
            />
          ),
        },
      ];
    }
  } else {
    const data = cashflowSeries(ordered);
    const series = withData([
      {
        key: 'operating',
        label: 'Flujo operativo',
        values: data.operatingCashFlow,
        color: 'var(--accent)',
      },
      {
        key: 'free',
        label: 'Flujo de caja libre',
        values: data.freeCashFlow,
        color: 'var(--positive)',
      },
    ]);
    if (series.length > 0) {
      charts = [
        {
          key: 'cashflow',
          node: (
            <BarChart
              title="Flujo operativo y flujo de caja libre"
              categories={categories}
              series={series}
              unitLabel={unit}
              {...amountFormats}
            />
          ),
        },
      ];
    }
  }

  if (charts.length === 0) return null;
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-charts={statement}>
      {charts.map((chart) => (
        <Card key={chart.key} padding="sm" className="min-w-0 sm:p-4">
          {chart.node}
        </Card>
      ))}
    </div>
  );
}
