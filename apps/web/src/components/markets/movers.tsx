import type { MarketMovers, OverviewItem } from '@invertir/shared';
import { Card, Section, TBody, THead, Table, Th, Tr } from '@/components/ui';
import { MoverRow } from './mover-row';

interface MoversPanelProps {
  id: string;
  title: string;
  items: readonly OverviewItem[];
  showVolume?: boolean;
}

function MoversPanel({ id, title, items, showVolume = false }: MoversPanelProps) {
  const titleId = `${id}-titulo`;
  return (
    <Card as="section" padding="none" aria-labelledby={titleId} className="min-w-0 overflow-hidden">
      <h3 id={titleId} className="border-b px-3 py-2 text-sm font-semibold">
        {title}
      </h3>
      {items.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">Sin datos ahora</p>
      ) : (
        <Table caption={title} dense>
          <THead>
            <Tr>
              <Th>Símbolo</Th>
              <Th numeric>Precio</Th>
              <Th numeric>Cambio %</Th>
              {showVolume && <Th numeric>Volumen</Th>}
            </Tr>
          </THead>
          <TBody>
            {items.map((item) => (
              <MoverRow key={item.instrument.symbol} item={item} showVolume={showVolume} />
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  );
}

/** Los que más suben, los que más bajan y los más negociados: lado a lado en escritorio. */
export function Movers({ movers }: { movers: MarketMovers }) {
  return (
    <Section
      id="mercado-movers"
      title="Los que más se mueven"
      description="Entre las acciones y los ETF de EE.UU. con cotización."
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <MoversPanel id="movers-suben" title="Más suben" items={movers.gainers} />
        <MoversPanel id="movers-bajan" title="Más bajan" items={movers.losers} />
        <MoversPanel
          id="movers-negociadas"
          title="Más negociadas"
          items={movers.mostActive}
          showVolume
        />
      </div>
    </Section>
  );
}
