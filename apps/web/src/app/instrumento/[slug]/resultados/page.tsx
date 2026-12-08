import { slugToSymbol, supportsFundamentals } from '@invertir/shared';
import type { Metadata } from 'next';
import {
  EarningsHistory,
  NextEarnings,
  RecommendationsSection,
  Unavailable,
} from '@/components/fundamentals/earnings-section';
import { FundamentalsError } from '@/components/fundamentals/fundamentals-error';
import { FundamentalsGate } from '@/components/fundamentals/fundamentals-gate';
import { buildEarningsRows } from '@/components/fundamentals/lib/earnings';
import { NO_STORE, orNull } from '@/components/fundamentals/lib/load';
import { NotStockNotice } from '@/components/fundamentals/not-stock-notice';
import { SectionHeader } from '@/components/fundamentals/section-header';
import {
  getEarnings,
  getFinancials,
  getFundamentals,
  getRecommendations,
  isApiError,
} from '@/lib/api';
import { loadInstrument } from '../instrument';

type ResultadosPageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: ResultadosPageProps): Promise<Metadata> {
  const { slug } = await params;
  const symbol = slugToSymbol(slug);
  return { title: symbol ? `Resultados de ${symbol}` : 'Resultados' };
}

/**
 * Pestaña "Resultados" de la ficha (`/instrumento/<slug>/resultados`): la próxima fecha de
 * resultados, el BPA estimado frente al real (con el BPA oficial de la SEC al lado) y las
 * recomendaciones de los analistas. Las fechas, estimaciones y recomendaciones vienen de Finnhub,
 * que es opcional: sin él cada parte dice "No disponible" y el resto sigue funcionando.
 */
export default async function ResultadosPage({ params }: ResultadosPageProps) {
  const { slug } = await params;
  const instrument = await loadInstrument(slug);
  if (!supportsFundamentals(instrument.type)) return <NotStockNotice />;

  const { symbol } = instrument;
  let overview;
  try {
    // Todo a la vez; cada parte opcional puede faltar sin romper las demás.
    const [fundamentals, earnings, recommendations, quarters] = await Promise.all([
      getFundamentals(symbol, NO_STORE),
      orNull(getEarnings(symbol, NO_STORE)),
      orNull(getRecommendations(symbol, NO_STORE)),
      orNull(getFinancials(symbol, { period: 'quarter', limit: 24 }, NO_STORE)),
    ]);
    overview = { fundamentals, earnings, recommendations, quarters };
  } catch (error) {
    if (!isApiError(error)) throw error;
    return <FundamentalsError />;
  }

  const { fundamentals, earnings, recommendations, quarters } = overview;
  const earningsRows = earnings ? buildEarningsRows(earnings.history, quarters?.rows ?? []) : [];
  const hasEarnings = earnings !== null && (earnings.next !== null || earningsRows.length > 0);
  const hasRecommendations = recommendations !== null && recommendations.trends.length > 0;
  // Solo se espera (con la animación de descarga) si todavía no hay nada que enseñar y los
  // informes se están descargando; en los demás casos cada parte explica lo que falta.
  const waiting =
    !hasEarnings &&
    !hasRecommendations &&
    (fundamentals.status === 'pending' || fundamentals.status === 'loading');

  return (
    <div className="space-y-6">
      <SectionHeader title="Resultados">
        Próxima fecha de resultados, BPA estimado frente a real y recomendaciones de los analistas.
      </SectionHeader>

      <FundamentalsGate
        status={fundamentals.status}
        message={fundamentals.message}
        hasData={!waiting}
      >
        {earnings !== null && hasEarnings ? (
          <>
            <NextEarnings next={earnings.next} />
            {earningsRows.length > 0 && <EarningsHistory rows={earningsRows} />}
          </>
        ) : (
          <Unavailable what="Las fechas de resultados y las estimaciones" />
        )}

        {hasRecommendations && recommendations ? (
          <RecommendationsSection trends={recommendations.trends} />
        ) : (
          <Unavailable what="Las recomendaciones de los analistas" />
        )}
      </FundamentalsGate>
    </div>
  );
}
