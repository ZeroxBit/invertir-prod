import type { PortfolioCurrency, PortfolioTotals } from '@invertir/shared';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui';
import { formatMoney, NO_DATA } from '@/lib/portfolio/format';
import { Gain } from './gain';
import { InfoTip } from './info-tip';

/** Un total en segundo plano: nombre con su explicación y el importe. */
function Detail({
  label,
  tip,
  children,
  align,
}: {
  label: string;
  tip?: ReactNode;
  children: ReactNode;
  align?: 'start' | 'end';
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b py-2 last:border-b-0 sm:block sm:border-b-0 sm:py-0">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {label}
        {tip && (
          <InfoTip term={label} align={align}>
            {tip}
          </InfoTip>
        )}
      </dt>
      <dd className="tabular text-sm font-medium sm:mt-0.5">{children}</dd>
    </div>
  );
}

function missingTip(value: number | null): ReactNode {
  return value === null ? ' Falta algún dato de las posiciones, por eso aparece «Sin dato».' : null;
}

/**
 * Cabecera del portafolio: valor total, ganancia del día y ganancia total (importe y porcentaje) y,
 * en segundo plano, costo, capital neto aportado y las ganancias no realizada y realizada y los
 * dividendos. Todo en la divisa base; lo que falta es "Sin dato" (nunca un cero).
 */
export function PortfolioSummary({
  totals,
  currency,
}: {
  totals: PortfolioTotals;
  currency: PortfolioCurrency;
}) {
  const money = (value: number | null) => formatMoney(value, currency);

  return (
    <section aria-label="Resumen del portafolio" className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Card data-testid="total-value" className="sm:col-span-2 lg:col-span-1">
          <p className="text-sm text-muted-foreground">Valor total</p>
          <p className="tabular mt-1 text-2xl font-bold sm:text-3xl">
            {totals.value === null ? (
              <span className="text-muted-foreground">{NO_DATA}</span>
            ) : (
              money(totals.value)
            )}
          </p>
        </Card>
        <Card data-testid="day-gain">
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            Ganancia del día
            <InfoTip term="Ganancia del día">
              Cuánto subió o bajó el valor hoy. No cuenta lo que compraste ni lo que vendiste hoy,
              solo el movimiento de los precios.
            </InfoTip>
          </p>
          <p className="mt-1 text-xl font-bold sm:text-2xl">
            <Gain value={totals.dayGain} percent={totals.dayGainPercent} currency={currency} wrap />
          </p>
        </Card>
        <Card data-testid="total-gain">
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            Ganancia total
            <InfoTip term="Ganancia total" align="end">
              Lo que llevas ganado o perdido en total: el valor actual menos el capital neto
              aportado. Es la suma de la ganancia no realizada, la realizada y los dividendos.
            </InfoTip>
          </p>
          <p className="mt-1 text-xl font-bold sm:text-2xl">
            <Gain
              value={totals.totalGain}
              percent={totals.totalGainPercent}
              currency={currency}
              wrap
            />
          </p>
        </Card>
      </div>

      <Card padding="sm" className="sm:px-4">
        <dl
          className="grid gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5"
          data-testid="secondary-totals"
        >
          <Detail
            label="Costo"
            tip={
              <>
                Lo que pagaste por lo que aún tienes, con las comisiones de compra.
                {missingTip(totals.cost)}
              </>
            }
          >
            {money(totals.cost)}
          </Detail>
          <Detail
            label="Capital neto aportado"
            tip={
              <>
                Todo el dinero que has puesto: tus compras menos tus ventas y los dividendos que
                cobraste. La ganancia total es el valor actual menos esta cifra.
                {missingTip(totals.netContributed)}
              </>
            }
          >
            {money(totals.netContributed)}
          </Detail>
          <Detail
            label="Ganancia no realizada"
            tip={
              <>
                Lo que ganarías o perderías si vendieras hoy lo que tienes (valor menos costo).
                Todavía no es dinero tuyo: cambia con los precios.
                {missingTip(totals.unrealizedGain)}
              </>
            }
          >
            <Gain value={totals.unrealizedGain} currency={currency} show="amount" />
          </Detail>
          <Detail
            label="Ganancia realizada"
            tip="Lo que ganaste o perdiste con las ventas que ya hiciste."
          >
            <Gain value={totals.realizedGain} currency={currency} show="amount" />
          </Detail>
          <Detail
            label="Dividendos"
            align="end"
            tip="Dividendos cobrados, ya sin las retenciones o comisiones."
          >
            {money(totals.dividends)}
          </Detail>
        </dl>
      </Card>
    </section>
  );
}
