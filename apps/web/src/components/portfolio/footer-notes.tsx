import type { PortfolioFxRate, PortfolioResponse } from '@invertir/shared';
import type { ReactNode } from 'react';
import { LocalTime } from '@/lib/local-time';
import { formatIsoDate } from '@/lib/portfolio/format';

/** Cada cuánto se actualizan los precios, en palabras (`cada 10 s`, `cada 2 min`). */
export function describeQuoteInterval(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
    return 'Los precios se actualizan mientras el worker esté en marcha (todavía no se sabe cada cuánto).';
  }
  if (seconds < 60) return `Los precios se actualizan cada ${Math.round(seconds)} s.`;
  const minutes = Math.round(seconds / 60);
  return `Los precios se actualizan cada ${minutes} min.`;
}

/**
 * Un tipo de cambio con su fecha y de dónde sale. El cierre diario lleva solo la fecha de la
 * sesión; la cotización, su hora en la zona del navegador (`LocalTime`, como el resto de la web).
 */
export function describeFxRate(rate: PortfolioFxRate): ReactNode {
  const source = rate.source === 'quote' ? 'cotización' : 'cierre diario';
  const when =
    rate.at.length >= 10 && rate.source === 'daily' ? (
      formatIsoDate(rate.at.slice(0, 10))
    ) : (
      <LocalTime iso={rate.at} />
    );
  const value = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 6 }).format(rate.rate);
  return (
    <>
      {rate.pair}: {value} ({source} del {when})
    </>
  );
}

/**
 * Pie de la página: cada cuánto se actualizan los precios, qué tipo de cambio se usó y de cuándo,
 * el método de costo y que es informativo (no es asesoría fiscal ni de inversión).
 */
export function PortfolioFooterNotes({ portfolio }: { portfolio: PortfolioResponse }) {
  const { fxRates, currency, quoteIntervalSeconds } = portfolio;
  return (
    <footer
      className="space-y-1.5 border-t pt-4 text-xs leading-relaxed text-muted-foreground"
      data-testid="portfolio-footer"
    >
      <p>{describeQuoteInterval(quoteIntervalSeconds)}</p>
      <div>
        {fxRates.length > 0 ? (
          <>
            <p>
              Tipo de cambio para convertir el valor actual a {currency}: el más reciente de cada
              par. El costo de cada operación se convierte con el tipo de cambio de su fecha (el
              cierre diario del par o el que escribiste).
            </p>
            <ul className="mt-1 list-disc pl-5">
              {fxRates.map((rate) => (
                <li key={rate.pair}>{describeFxRate(rate)}</li>
              ))}
            </ul>
          </>
        ) : (
          <p>No se usó ningún tipo de cambio: todo está en la misma divisa.</p>
        )}
      </div>
      <p>
        Método de costo promedio: la comisión de una compra suma al costo y la de una venta resta
        del ingreso. Un split cambia la cantidad, no el costo total.
      </p>
      <p>
        Información solo con fines informativos: no es asesoría fiscal ni de inversión. Verifica tus
        cifras con los estados de cuenta de tu casa de bolsa.
      </p>
    </footer>
  );
}
