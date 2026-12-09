import { parseScreenerParams } from '@invertir/shared';
import type { Metadata } from 'next';
import { ScreenerView } from '@/components/screener/screener-view';
import { formatNumber } from '@/lib/format';
import { loadSavedScreens, loadScreener } from '@/lib/screener/load';

export const metadata: Metadata = { title: 'Filtro de acciones' };

type ScreenerPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** La nota bajo el título: qué valores se filtran y cómo ampliarlos. */
function universeNote(universe: number): string {
  const subject =
    universe === 1
      ? 'el único valor del que la app tiene datos'
      : `los ${formatNumber(universe)} valores de los que la app tiene datos`;
  return `Filtra ${subject}: los que sigues, tus favoritos, tus posiciones y alertas, y las acciones cuyas fichas abriste. Para ampliarlo, añade valores a favoritos.`;
}

/**
 * Filtro de acciones (`/screener`): acciones y ETF con datos, filtrados y ordenados por lo que diga
 * la URL. La URL se lee con `parseScreenerParams` y se escribe con `serializeScreenerParams`, ambos de
 * `@invertir/shared` (los mismos que usa la API): lo que no es válido se ignora y la página sigue
 * funcionando. Los datos y los filtros guardados se piden en el servidor, a la vez, y se pasan al
 * navegador; si la API no responde, la pantalla lo cuenta con «Reintentar».
 */
export default async function ScreenerPage({ searchParams }: ScreenerPageProps) {
  const params = await searchParams;
  const { query } = parseScreenerParams(params);
  const [response, saved] = await Promise.all([loadScreener(query), loadSavedScreens()]);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Filtro de acciones</h1>
        {response !== null && (
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            {universeNote(response.universe)}
          </p>
        )}
      </header>
      <ScreenerView query={query} response={response} initialSaved={saved} />
    </div>
  );
}
