import type {
  InstrumentDetail,
  TechnicalAnalysis,
  TechnicalSummaryResponse,
  TechnicalTimeframe,
} from '@invertir/shared';
import { AutoRefresh } from '@/components/markets/auto-refresh';
import { Card, Section } from '@/components/ui';
import { AnalysisHeader } from './analysis-header';
import { Gauge } from './gauge';
import { HowItWorks } from './how-it-works';
import { buildSelectorItems } from './lib/selector';
import { describeIntervalNotice, type IntervalNotice } from './lib/timeframes';
import { MovingAveragesTable } from './moving-averages-table';
import { OscillatorsTable } from './oscillators-table';
import { PivotsTable } from './pivots-table';
import { TimeframeSelector } from './timeframe-selector';

export interface TechnicalViewProps {
  instrument: InstrumentDetail;
  interval: TechnicalTimeframe;
  /** Aviso si no se pudo usar la temporalidad pedida en la URL. */
  notice: IntervalNotice | null;
  /** Análisis de la temporalidad; `null` si el instrumento no está en seguimiento. */
  analysis: TechnicalAnalysis | null;
  /** Señales de todas las temporalidades; `null` si la API no las dio. */
  summary: TechnicalSummaryResponse | null;
}

function EmptyState() {
  return (
    <Card className="py-10 text-center">
      <p className="font-medium">No hay datos suficientes para el análisis técnico</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Todavía no hay velas de esta temporalidad. Prueba con otra o vuelve más tarde.
      </p>
    </Card>
  );
}

/**
 * Contenido de la pestaña "Análisis técnico": cabecera, selector de temporalidad, los tres
 * velocímetros (resumen, medias móviles y osciladores) y las tablas de medias móviles,
 * osciladores y pivotes. Se renderiza en el servidor y se refresca cada 60 s.
 */
export function TechnicalView({
  instrument,
  interval,
  notice,
  analysis,
  summary,
}: TechnicalViewProps) {
  const { symbol, type } = instrument;
  const items = buildSelectorItems(summary, instrument.intraday);
  const label = items.find((item) => item.interval === interval)?.label ?? interval;
  const available = analysis?.available === true;

  return (
    <div className="space-y-6">
      <AnalysisHeader instrument={instrument} interval={interval} analysis={analysis} />

      {notice && (
        <p role="status" className="text-sm text-warning">
          {describeIntervalNotice(notice)}
        </p>
      )}

      <TimeframeSelector symbol={symbol} active={interval} items={items} />

      {!available || !analysis?.summary ? (
        <EmptyState />
      ) : (
        <>
          <section
            aria-label="Resumen de señales"
            className="grid gap-4 md:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr]"
          >
            <Card className="md:col-span-2 lg:col-span-1">
              <Gauge title="Resumen" tally={analysis.summary.overall} size="lg" />
            </Card>
            <Card className="flex items-center">
              <Gauge title="Medias móviles" tally={analysis.summary.movingAverages} />
            </Card>
            <Card className="flex items-center">
              <Gauge title="Osciladores" tally={analysis.summary.oscillators} />
            </Card>
          </section>

          {/* Medias y osciladores lado a lado en pantallas muy anchas; apilados en el resto. */}
          <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
            <Section
              id="tecnico-medias"
              className="min-w-0"
              title="Medias móviles"
              description="Compra si el precio está por encima de la media; venta si está por debajo."
              headingLevel="h3"
            >
              <Card padding="none">
                <MovingAveragesTable
                  rows={analysis.movingAverages}
                  symbol={symbol}
                  type={type}
                  caption={`Medias móviles de ${symbol} (${label})`}
                />
              </Card>
            </Section>

            <Section
              id="tecnico-osciladores"
              className="min-w-0"
              title="Osciladores"
              description="Cada indicador con su valor, su señal y, si la hay, una nota."
              headingLevel="h3"
            >
              <Card padding="none">
                <OscillatorsTable
                  rows={analysis.oscillators}
                  caption={`Osciladores de ${symbol} (${label})`}
                />
              </Card>
            </Section>
          </div>

          <Section
            id="tecnico-pivotes"
            title="Puntos pivote"
            description="Niveles de soporte (S) y resistencia (R) calculados con la última vela cerrada."
            headingLevel="h3"
          >
            <Card padding="none">
              <PivotsTable
                rows={analysis.pivots}
                symbol={symbol}
                type={type}
                caption={`Puntos pivote de ${symbol} (${label})`}
              />
            </Card>
          </Section>
        </>
      )}

      <HowItWorks />
      <AutoRefresh />
    </div>
  );
}
