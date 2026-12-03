import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { InstrumentHeader } from '@/components/instrument/instrument-header';
import { UntrackedNotice } from '@/components/instrument/untracked-notice';
import { Tabs } from '@/components/ui';
import { FavoritesSeed } from '@/lib/favorites';
import { loadFavorites } from '@/lib/favorites/server';
import { instrumentHref } from '@/lib/links';
import { loadInstrument } from './instrument';

interface LayoutProps {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Pick<LayoutProps, 'params'>): Promise<Metadata> {
  const { slug } = await params;
  const instrument = await loadInstrument(slug);
  return {
    title: `${instrument.symbol} · ${instrument.name}`,
    description: `${instrument.name} (${instrument.symbol}) en ${instrument.exchange}: cotización en vivo, gráfico y datos históricos.`,
  };
}

/**
 * Ficha de un instrumento: cabecera con el precio en vivo, aviso si no está en seguimiento y las
 * pestañas Resumen, Gráfico, Análisis técnico e Históricos (rutas hijas de `/instrumento/<slug>`).
 */
export default async function InstrumentLayout({ children, params }: LayoutProps) {
  const { slug } = await params;
  // Los favoritos se piden a la vez que el instrumento: la estrella sale marcada ya en el HTML.
  const favoritesRequest = loadFavorites();
  favoritesRequest.catch(() => undefined);
  const instrument = await loadInstrument(slug);
  const { symbol } = instrument;
  const favorites = await favoritesRequest;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      <FavoritesSeed response={favorites} />
      <InstrumentHeader instrument={instrument} />
      {!instrument.tracked && <UntrackedNotice />}
      <Tabs
        aria-label={`Secciones de ${symbol}`}
        items={[
          { href: instrumentHref(symbol), label: 'Resumen', exact: true },
          { href: instrumentHref(symbol, 'grafico'), label: 'Gráfico' },
          { href: instrumentHref(symbol, 'tecnico'), label: 'Análisis técnico' },
          { href: instrumentHref(symbol, 'historicos'), label: 'Históricos' },
        ]}
      />
      {children}
    </div>
  );
}
