'use client';

import type { PortfolioCurrency, PortfolioRange, PortfolioTransaction } from '@invertir/shared';
import { useEffect, useMemo, useState } from 'react';
import { Section } from '@/components/ui';
import { getPortfolio, getPortfolioHistory } from '@/lib/api';
import { useIsClient } from '@/lib/use-is-client';
import {
  DEFAULT_PORTFOLIO_CURRENCY,
  PORTFOLIO_CURRENCY_PARAM,
  readStoredCurrency,
  storeCurrency,
  writeCurrencyToUrl,
} from '@/lib/portfolio/currency';
import { AllocationSection } from './allocation';
import { ClosedPositionsSection } from './closed-positions';
import { CurrencySelector } from './currency-selector';
import { PortfolioFooterNotes } from './footer-notes';
import {
  MockDataNotice,
  PortfolioEmpty,
  PortfolioError,
  PortfolioSkeleton,
  WarningsNotice,
} from './notices';
import { PositionsSection } from './positions';
import { PortfolioSummary } from './summary';
import { TransactionDialog } from './transaction-dialog';
import { TransactionsSection } from './transactions';
import { useLiveRefresh } from './use-live-refresh';
import { useResource } from './use-resource';
import { ValueChart } from './value-chart';

type DialogState =
  { mode: 'closed' } | { mode: 'create' } | { mode: 'edit'; transaction: PortfolioTransaction };

/** Rango del gráfico con el que se abre la página. */
export const DEFAULT_RANGE: PortfolioRange = '1Y';

export interface PortfolioViewProps {
  /** Divisa que venía en la URL (`?moneda=MXN`), o `null` si no venía (se usa la recordada en el navegador). */
  initialCurrency: PortfolioCurrency | null;
}

/**
 * Página del portafolio: cabecera con los totales, gráfico del valor frente al capital aportado,
 * posiciones, distribución, operaciones (con alta, edición y borrado) y posiciones cerradas. Los
 * datos se piden desde el navegador; la divisa viene de la URL o, si no, de la que se recordó
 * (mientras se lee del navegador se ve el esqueleto, así no parpadea USD antes de MXN).
 */
export function PortfolioView({ initialCurrency }: PortfolioViewProps) {
  const isClient = useIsClient();
  const [choice, setChoice] = useState<PortfolioCurrency | null>(initialCurrency);
  const currency: PortfolioCurrency | null =
    choice ?? (isClient ? (readStoredCurrency() ?? DEFAULT_PORTFOLIO_CURRENCY) : null);
  const [range, setRange] = useState<PortfolioRange>(DEFAULT_RANGE);
  const [dialog, setDialog] = useState<DialogState>({ mode: 'closed' });
  const [version, setVersion] = useState(0);

  const portfolio = useResource(currency ? `portfolio|${currency}` : null, (signal) =>
    getPortfolio(currency as PortfolioCurrency, { signal }),
  );
  const history = useResource(
    currency ? `history|${currency}|${range}` : null,
    (signal) => getPortfolioHistory(currency as PortfolioCurrency, range, { signal }),
    currency ?? undefined,
  );

  // La divisa recordada se refleja también en la URL (sin recargar).
  useEffect(() => {
    if (!currency || choice !== null) return;
    if (readStoredCurrency() === null) return;
    if (new URL(window.location.href).searchParams.has(PORTFOLIO_CURRENCY_PARAM)) return;
    writeCurrencyToUrl(currency);
  }, [currency, choice]);

  const data = portfolio.data;
  const symbols = useMemo(
    () => (data ? data.positions.map((position) => position.instrument.symbol) : []),
    [data],
  );
  useLiveRefresh(symbols, portfolio.reload);

  function handleCurrency(next: PortfolioCurrency) {
    setChoice(next);
    storeCurrency(next);
    writeCurrencyToUrl(next);
  }

  function handleChanged() {
    portfolio.reload();
    history.reload();
    setVersion((current) => current + 1);
  }

  const empty = data !== null && data.positions.length === 0 && data.closedPositions.length === 0;
  const filterSymbols = useMemo(
    () =>
      data
        ? [
            ...data.positions.map((position) => position.instrument.symbol),
            ...data.closedPositions.map((position) => position.instrument.symbol),
          ]
        : [],
    [data],
  );

  let body;
  if (currency === null || (data === null && portfolio.error === null)) {
    body = <PortfolioSkeleton />;
  } else if (data === null) {
    body = <PortfolioError onRetry={portfolio.reload} />;
  } else if (empty) {
    body = <PortfolioEmpty onAdd={() => setDialog({ mode: 'create' })} />;
  } else {
    body = (
      <>
        <MockDataNotice kind={data.marketDataKind} />
        <WarningsNotice warnings={data.warnings} />
        {portfolio.error !== null && (
          <p role="status" className="text-sm text-warning">
            No se pudieron actualizar los datos; se muestran los últimos que llegaron.
          </p>
        )}
        <PortfolioSummary totals={data.totals} currency={data.currency} />

        <Section
          id="evolucion"
          title="Evolución"
          description="Valor del portafolio frente al capital que has aportado."
        >
          <ValueChart
            points={history.data?.points ?? null}
            currency={history.data?.currency ?? data.currency}
            range={range}
            onRangeChange={setRange}
            loading={history.loading}
            failed={history.error !== null && history.data === null}
            onRetry={history.reload}
          />
        </Section>

        <Section
          id="posiciones"
          title="Posiciones"
          description={`${data.positions.length} de ${data.maxOpenPositions} posiciones abiertas.`}
        >
          <PositionsSection positions={data.positions} currency={data.currency} />
        </Section>

        <Section
          id="distribucion"
          title="Distribución"
          description="Cómo se reparte el valor de lo que tienes."
        >
          <AllocationSection allocation={data.allocation} currency={data.currency} />
        </Section>

        <Section
          id="operaciones"
          title="Operaciones"
          description="Tu historial de compras, ventas, dividendos y splits."
        >
          <TransactionsSection
            symbols={filterSymbols}
            version={version}
            onEdit={(transaction) => setDialog({ mode: 'edit', transaction })}
            onDeleted={handleChanged}
          />
          <ClosedPositionsSection positions={data.closedPositions} currency={data.currency} />
        </Section>

        <PortfolioFooterNotes portfolio={data} />
      </>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Portafolio</h1>
        <div className="flex flex-wrap items-center gap-3">
          <CurrencySelector
            value={currency}
            onChange={handleCurrency}
            disabled={currency === null}
          />
          <button
            type="button"
            onClick={() => setDialog({ mode: 'create' })}
            aria-haspopup="dialog"
            className="h-10 cursor-pointer rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90"
          >
            Añadir operación
          </button>
        </div>
      </header>

      {body}

      <TransactionDialog
        key={dialog.mode === 'edit' ? `edit-${dialog.transaction.id}` : dialog.mode}
        open={dialog.mode !== 'closed'}
        onClose={() => setDialog({ mode: 'closed' })}
        transaction={dialog.mode === 'edit' ? dialog.transaction : undefined}
        onSaved={handleChanged}
      />
    </div>
  );
}
