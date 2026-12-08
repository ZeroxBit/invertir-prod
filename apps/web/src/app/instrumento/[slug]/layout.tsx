import { supportsFundamentals } from '@invertir/shared';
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
 * pestañas Resumen, Gráfico, Análisis técnico, Finanzas, Ratios, Resultados, Perfil (estas cuatro
 * solo en las acciones) e Históricos (rutas hijas de `/instrumento/<slug>`).
 */
export default async function InstrumentLayout({ children, params }: LayoutProps) {
  const { slug } = await params;
  // Los favoritos se piden a la vez que el instrumento: la estrella sale marcada ya en el HTML.
  const favoritesRequest = loadFavorites();
  favoritesRequest.catch(() => undefined);
  const instrument = await loadInstrument(slug);
  const { symbol } = instrument;
  const favorites = await favoritesRequest;
  // Los fundamentales (estados financieros, ratios, resultados y perfil) son solo de las acciones.
  const fundamentalTabs = supportsFundamentals(instrument.type)
    ? [
        { href: instrumentHref(symbol, 'finanzas'), label: 'Finanzas' },
        { href: instrumentHref(symbol, 'ratios'), label: 'Ratios' },
        { href: instrumentHref(symbol, 'resultados'), label: 'Resultados' },
        { href: instrumentHref(symbol, 'perfil'), label: 'Perfil' },
      ]
    : [];

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      <FavoritesSeed response={favorites} />
      <InstrumentHeader instrument={instrument} />
      {!instrument.tracked && <UntrackedNotice instrument={instrument} />}
      <Tabs
        aria-label={`Secciones de ${symbol}`}
        items={[
          { href: instrumentHref(symbol), label: 'Resumen', exact: true },
          { href: instrumentHref(symbol, 'grafico'), label: 'Gráfico' },
          { href: instrumentHref(symbol, 'tecnico'), label: 'Análisis técnico' },
          ...fundamentalTabs,
          { href: instrumentHref(symbol, 'historicos'), label: 'Históricos' },
        ]}
      />
      {children}
    </div>
  );
}
