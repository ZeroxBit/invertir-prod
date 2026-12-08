import { slugToSymbol, supportsFundamentals } from '@invertir/shared';
import type { Metadata } from 'next';
import { FundamentalsError } from '@/components/fundamentals/fundamentals-error';
import { FundamentalsGate } from '@/components/fundamentals/fundamentals-gate';
import { NO_STORE } from '@/components/fundamentals/lib/load';
import { NotStockNotice } from '@/components/fundamentals/not-stock-notice';
import { ProfileCard } from '@/components/fundamentals/profile-card';
import { RefreshingNote } from '@/components/fundamentals/refreshing-note';
import { SectionHeader } from '@/components/fundamentals/section-header';
import { getFundamentals, isApiError } from '@/lib/api';
import { loadInstrument } from '../instrument';

type PerfilPageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: PerfilPageProps): Promise<Metadata> {
  const { slug } = await params;
  const symbol = slugToSymbol(slug);
  return { title: symbol ? `Perfil de ${symbol}` : 'Perfil' };
}

/**
 * Pestaña "Perfil" de la ficha (`/instrumento/<slug>/perfil`): datos de la empresa (nombre legal,
 * actividad, cierre fiscal, capitalización, web…) y el enlace a sus informes en la SEC. Solo las
 * acciones.
 */
export default async function PerfilPage({ params }: PerfilPageProps) {
  const { slug } = await params;
  const instrument = await loadInstrument(slug);
  if (!supportsFundamentals(instrument.type)) return <NotStockNotice />;

  let overview;
  try {
    overview = await getFundamentals(instrument.symbol, NO_STORE);
  } catch (error) {
    if (!isApiError(error)) throw error;
    return <FundamentalsError />;
  }

  return (
    <div className="space-y-6">
      <SectionHeader title="Perfil">
        Datos de la empresa y enlace a sus informes oficiales.
      </SectionHeader>
      <FundamentalsGate
        status={overview.status}
        message={overview.message}
        hasData={overview.profile !== null}
        emptyText="Todavía no hay un perfil de esta empresa."
      >
        <RefreshingNote status={overview.status} />
        {overview.profile && <ProfileCard profile={overview.profile} />}
      </FundamentalsGate>
    </div>
  );
}
