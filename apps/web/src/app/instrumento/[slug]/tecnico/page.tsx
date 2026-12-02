import {
  slugToSymbol,
  type TechnicalAnalysis,
  type TechnicalSummaryResponse,
} from '@invertir/shared';
import type { Metadata } from 'next';
import { AnalysisHeader } from '@/components/technical/analysis-header';
import { resolveInterval } from '@/components/technical/lib/timeframes';
import { TechnicalError } from '@/components/technical/technical-error';
import { TechnicalView } from '@/components/technical/technical-view';
import { getTechnical, getTechnicalSummary, isApiError } from '@/lib/api';
import { loadInstrument } from '../instrument';

type TecnicoPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({
  params,
}: Pick<TecnicoPageProps, 'params'>): Promise<Metadata> {
  const { slug } = await params;
  const symbol = slugToSymbol(slug);
  return { title: symbol ? `Análisis técnico de ${symbol}` : 'Análisis técnico' };
}

/**
 * Pestaña "Análisis técnico" de la ficha (`/instrumento/<slug>/tecnico?interval=`): velocímetros
 * de señales, medias móviles, osciladores y pivotes. La temporalidad viaja en la URL (por defecto
 * `1d`); una inválida, o una intradía en un instrumento sin datos intradía, vuelve a la diaria con
 * un aviso. Pide el resumen de todas las temporalidades y el análisis de la elegida en paralelo.
 */
export default async function TecnicoPage({ params, searchParams }: TecnicoPageProps) {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const instrument = await loadInstrument(slug);
  const { interval, notice } = resolveInterval(raw.interval, instrument.intraday);

  // Sin seguimiento no hay velas: no se pide nada a la API (el aviso del layout ya lo explica).
  if (!instrument.tracked) {
    return (
      <TechnicalView
        instrument={instrument}
        interval={interval}
        notice={notice}
        analysis={null}
        summary={null}
      />
    );
  }

  let analysis: TechnicalAnalysis;
  let summary: TechnicalSummaryResponse | null;
  try {
    const noStore = { cache: 'no-store' } as const;
    [summary, analysis] = await Promise.all([
      // Sin el resumen el selector pierde las insignias, pero la página sigue siendo útil.
      getTechnicalSummary(instrument.symbol, noStore).catch((error: unknown) => {
        if (isApiError(error)) return null;
        throw error;
      }),
      getTechnical(instrument.symbol, interval, noStore),
    ]);
  } catch (error) {
    // Una API caída no debe romper la ficha: se explica y se deja reintentar. Cualquier otro
    // error es un fallo de programación y debe llegar al límite de errores de Next.
    if (!isApiError(error)) throw error;
    return (
      <div className="space-y-6">
        <AnalysisHeader instrument={instrument} interval={interval} analysis={null} />
        <TechnicalError />
      </div>
    );
  }

  return (
    <TechnicalView
      instrument={instrument}
      interval={interval}
      notice={notice}
      analysis={analysis}
      summary={summary}
    />
  );
}
