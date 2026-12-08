import type { ClosedPosition, PortfolioCurrency } from '@invertir/shared';
import Link from 'next/link';
import { Card, Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { instrumentHref } from '@/lib/links';
import { formatIsoDate, formatMoney } from '@/lib/portfolio/format';
import { Gain } from './gain';

/**
 * Posiciones cerradas (se vendió todo lo que había), en una sección plegable: lo que dejó cada una
 * (realizada, dividendos y total). Sin ninguna no se pinta.
 */
export function ClosedPositionsSection({
  positions,
  currency,
}: {
  positions: readonly ClosedPosition[];
  currency: PortfolioCurrency;
}) {
  if (positions.length === 0) return null;
  return (
    <details className="group rounded-lg border bg-surface" data-testid="closed-positions">
      <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-base font-semibold">
        <span>
          Posiciones cerradas{' '}
          <span className="text-sm font-normal text-muted-foreground">({positions.length})</span>
        </span>
        <span aria-hidden="true" className="text-muted-foreground group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="border-t">
        <Card padding="none" className="rounded-none border-0">
          <Table caption="Posiciones cerradas">
            <THead>
              <Tr>
                <Th>Instrumento</Th>
                <Th>Cerrada</Th>
                <Th numeric>Realizada</Th>
                <Th numeric>Dividendos</Th>
                <Th numeric>Total</Th>
              </Tr>
            </THead>
            <TBody>
              {positions.map((position) => (
                <Tr key={`${position.instrument.symbol}|${position.closedAt}`}>
                  <Td>
                    <Link
                      href={instrumentHref(position.instrument.symbol)}
                      className="font-semibold text-accent hover:underline"
                    >
                      {position.instrument.symbol}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap">{formatIsoDate(position.closedAt)}</Td>
                  <Td numeric>
                    <Gain value={position.realizedGain.base} currency={currency} show="amount" />
                  </Td>
                  <Td numeric>{formatMoney(position.dividends.base, currency)}</Td>
                  <Td numeric>
                    <Gain value={position.totalGain.base} currency={currency} show="amount" />
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      </div>
    </details>
  );
}
