import type { CompanyProfile, FundamentalRatios } from '@invertir/shared';
import { Card, Section, cx } from '@/components/ui';
import { formatPrice } from '@/lib/format';
import { LocalTime } from '@/lib/local-time';
import { FINANCIAL_ENTITY_NOTE, RATIO_GROUPS, describeRatio, priceNote } from './lib/ratios';

/**
 * Precio con el que se calcularon los ratios y de dónde sale: la cotización real (con su fecha) o el
 * precio real según Finnhub (capitalización / acciones en circulación) si la acción no tiene
 * cotización en la plataforma. Los ratios usan siempre precios reales, aunque las cotizaciones de
 * la cabecera sean de prueba. Sin precio, dice qué ratios no se pueden calcular.
 */
export function PriceUsed({ ratios, currency }: { ratios: FundamentalRatios; currency: string }) {
  const note = priceNote(ratios);

  if (note.kind === 'none') {
    return (
      <p className="text-sm text-muted-foreground">
        Todavía no hay precio: los ratios que dependen de él (P/E, P/S, P/B, EV/EBITDA y los
        rendimientos) no se pueden calcular. Los demás sí.
      </p>
    );
  }

  const price = formatPrice(note.price, currency, { type: 'stock' });
  return (
    <p className="text-sm text-muted-foreground">
      Ratios calculados con el precio de{' '}
      <strong className="tabular font-semibold text-foreground">{price}</strong>
      {note.kind === 'quote' ? (
        <>
          {' '}
          (cotización
          {note.asOf && (
            <>
              {' '}
              del <LocalTime iso={note.asOf} />
            </>
          )}
          ).
        </>
      ) : (
        <>
          {' '}
          (precio real según Finnhub
          {note.asOf && (
            <>
              , del <LocalTime iso={note.asOf} />
            </>
          )}
          ).
        </>
      )}
    </p>
  );
}

export interface RatioCardsProps {
  ratios: FundamentalRatios;
  /** Los 4 últimos trimestres no declaran dividendos: los ratios de dividendo lo dicen. */
  noDividends?: boolean;
  profile: Pick<CompanyProfile, 'isFinancial'> | null;
  currency: string;
}

/**
 * Los ratios en tarjetas por grupo (valoración, rentabilidad, solidez, dividendo y crecimiento),
 * cada uno con una explicación en lenguaje llano. Un ratio que no se puede calcular dice por qué
 * ("No aplica (pérdidas)", "No aplica" en un banco, "Sin precio") en vez de una raya sin más.
 */
export function RatioCards({ ratios, profile, currency, noDividends = false }: RatioCardsProps) {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <PriceUsed ratios={ratios} currency={currency} />
        {profile?.isFinancial === true && (
          <p
            role="note"
            className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-sm"
          >
            {FINANCIAL_ENTITY_NOTE}
          </p>
        )}
      </div>

      {RATIO_GROUPS.map((group) => (
        <Section key={group.id} id={`ratios-${group.id}`} title={group.title} headingLevel="h3">
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {group.items.map((definition) => {
              const display = describeRatio(definition, ratios, profile, { noDividends });
              return (
                <Card
                  key={definition.key}
                  as="div"
                  padding="sm"
                  className="flex flex-col gap-1"
                  data-ratio={definition.key}
                >
                  <dt className="text-sm font-medium">{definition.label}</dt>
                  <dd
                    className={cx(
                      'tabular text-xl font-semibold tracking-tight',
                      display.tone !== 'value' && 'text-base font-medium text-muted-foreground',
                    )}
                    data-tone={display.tone}
                  >
                    {display.text}
                  </dd>
                  {display.note && (
                    <dd className="text-xs text-muted-foreground">{display.note}</dd>
                  )}
                  <dd className="text-xs leading-relaxed text-muted-foreground">
                    {definition.explanation}
                  </dd>
                </Card>
              );
            })}
          </dl>
        </Section>
      ))}
    </div>
  );
}
