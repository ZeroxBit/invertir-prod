import type { EarningsReport, RecommendationTrend } from '@invertir/shared';
import { Badge, Card, Section, Table, TBody, Td, Th, THead, Tr, cx } from '@/components/ui';
import { NO_VALUE, formatNumber, formatSessionDate } from '@/lib/format';
import { EpsChart, RecommendationsChart } from './earnings-charts';
import { periodLabel } from './lib/format';
import { recommendationPoints, type EarningsRow } from './lib/earnings';

/** Tarjeta "No disponible" de una fuente opcional (Finnhub). */
export function Unavailable({ what }: { what: string }) {
  return (
    <Card role="status" className="py-6 text-center">
      <p className="font-medium">No disponible</p>
      <p className="mx-auto mt-1 max-w-xl text-sm text-muted-foreground">
        {what} vienen de Finnhub, una fuente opcional. Sin su clave (o sin datos de esta empresa) no
        se muestran; el resto de la ficha no cambia.
      </p>
    </Card>
  );
}

/** Próxima fecha de resultados, o que no hay una confirmada en los próximos 30 días. */
export function NextEarnings({ next }: { next: EarningsReport | null }) {
  const date = next?.reportDate;
  return (
    <Card
      as="section"
      aria-label="Próximos resultados"
      className="flex flex-wrap items-center gap-x-6 gap-y-1"
    >
      <h3 className="text-sm font-semibold">Próximos resultados</h3>
      {next && date ? (
        <p className="text-sm">
          <time dateTime={date} className="font-semibold">
            {formatSessionDate(date)}
          </time>
          <span className="text-muted-foreground">
            {' '}
            · {periodLabel(next.fiscalYear, `Q${next.fiscalQuarter}` as 'Q1')}
          </span>
          {next.epsEstimate !== null && (
            <span className="text-muted-foreground">
              {' '}
              · BPA estimado {formatNumber(next.epsEstimate, { decimals: 2 })}
            </span>
          )}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Sin fecha confirmada en los próximos 30 días
        </p>
      )}
    </Card>
  );
}

const eps = (value: number | null) =>
  value === null ? NO_VALUE : formatNumber(value, { decimals: 2 });

/** Color y texto de una sorpresa (positiva, negativa o nula): el signo va siempre con el color. */
function Surprise({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted-foreground">{NO_VALUE}</span>;
  const up = value > 0;
  const down = value < 0;
  return (
    <span className={cx('tabular font-medium', up && 'text-positive', down && 'text-negative')}>
      <span className="sr-only">
        {up ? 'Superó la estimación: ' : down ? 'Por debajo de la estimación: ' : 'En línea: '}
      </span>
      {up ? '+' : ''}
      {formatNumber(value, { decimals: 1 })}%
    </span>
  );
}

export const EPS_NOTE =
  'El BPA de los analistas (Finnhub) es el ajustado: excluye partidas extraordinarias y cargos que los analistas consideran únicos. El BPA oficial (SEC) es el diluido que la empresa presenta en sus informes bajo las normas contables (GAAP). Por eso suelen ser distintos.';

/** Gráfico y tabla de BPA estimado frente a real, con la sorpresa y el BPA oficial de la SEC. */
export function EarningsHistory({ rows }: { rows: readonly EarningsRow[] }) {
  return (
    <Section
      id="resultados-bpa"
      title="BPA: estimado frente a real"
      description="Utilidad por acción de los últimos trimestres frente a lo que esperaban los analistas."
      headingLevel="h3"
    >
      <EpsChart rows={rows} />
      <Card padding="none">
        <Table caption="BPA estimado y real por trimestre" dense>
          <THead>
            <Tr>
              <Th>Trimestre</Th>
              <Th>Fin del trimestre</Th>
              <Th numeric>BPA estimado</Th>
              <Th numeric>BPA real (analistas)</Th>
              <Th numeric>Sorpresa</Th>
              <Th numeric>BPA oficial (SEC)</Th>
            </Tr>
          </THead>
          <TBody>
            {rows.map((row) => (
              <Tr key={row.key}>
                <th scope="row" className="px-3 py-2 text-left font-medium whitespace-nowrap">
                  {row.label}
                </th>
                <Td className="whitespace-nowrap text-muted-foreground">
                  {row.periodEnd ? formatSessionDate(row.periodEnd) : NO_VALUE}
                  {row.reportDate && (
                    <span className="block text-xs">
                      Presentó: {formatSessionDate(row.reportDate)}
                    </span>
                  )}
                </Td>
                <Td numeric>{eps(row.epsEstimate)}</Td>
                <Td numeric>{eps(row.epsActual)}</Td>
                <Td numeric>
                  <Surprise value={row.surprise} />
                </Td>
                <Td numeric>{eps(row.epsOfficial)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Card>
      <p role="note" className="text-xs leading-relaxed text-muted-foreground">
        {EPS_NOTE}
      </p>
    </Section>
  );
}

export const RECOMMENDATION_WARNING = 'No son una recomendación de inversión.';

/** Recomendaciones de los analistas por mes: barras apiladas y la tabla con las cifras. */
export function RecommendationsSection({ trends }: { trends: readonly RecommendationTrend[] }) {
  const points = recommendationPoints(trends);
  const latest = trends[0];
  return (
    <Section
      id="resultados-recomendaciones"
      title="Recomendaciones de los analistas"
      description="Cuántos analistas recomiendan comprar, mantener o vender cada mes."
      headingLevel="h3"
    >
      <p
        role="note"
        className="inline-flex w-fit items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-sm"
      >
        <Badge variant="warning">Aviso</Badge>
        {RECOMMENDATION_WARNING} Son opiniones de terceros con fines informativos.
      </p>
      <RecommendationsChart trends={trends} />
      <Card padding="none">
        <Table caption="Recomendaciones de los analistas: cifras por mes" dense>
          <THead>
            <Tr>
              <Th>Mes</Th>
              <Th numeric>Compra fuerte</Th>
              <Th numeric>Compra</Th>
              <Th numeric>Mantener</Th>
              <Th numeric>Venta</Th>
              <Th numeric>Venta fuerte</Th>
              <Th numeric>Total</Th>
            </Tr>
          </THead>
          <TBody>
            {[...points].reverse().map((point) => (
              <Tr key={point.period}>
                <th scope="row" className="px-3 py-2 text-left font-medium whitespace-nowrap">
                  {point.label}
                </th>
                <Td numeric>{point.strongBuy}</Td>
                <Td numeric>{point.buy}</Td>
                <Td numeric>{point.hold}</Td>
                <Td numeric>{point.sell}</Td>
                <Td numeric>{point.strongSell}</Td>
                <Td numeric className="font-semibold">
                  {point.total}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Card>
      {latest && (
        <p className="text-xs text-muted-foreground">
          Último mes con datos: {points.at(-1)?.label}.
        </p>
      )}
    </Section>
  );
}
