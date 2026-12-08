import type { MarketMovers, OverviewItem } from '@invertir/shared';
import { Card, Section, TBody, THead, Table, Th, Tr, cx } from '@/components/ui';
import { VOLUME_COLUMN } from './columns';
import { MoverRow } from './mover-row';

interface MoversPanelProps {
  id: string;
  title: string;
  items: readonly OverviewItem[];
  showVolume?: boolean;
  className?: string;
}

function MoversPanel({ id, title, items, showVolume = false, className }: MoversPanelProps) {
  const titleId = `${id}-titulo`;
  return (
    <Card
      as="section"
      padding="none"
      aria-labelledby={titleId}
      className={cx('min-w-0 overflow-hidden', className)}
    >
      <h3 id={titleId} className="border-b px-3 py-2 text-sm font-semibold">
        {title}
      </h3>
      {items.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">Sin datos ahora</p>
      ) : (
        // Celdas con 8 px de margen lateral (no 12): una tabla de tres columnas con precios de
        // 46,694.17 y cambios de -10.36 % tiene que caber sin desplazarse (ver `MoverRow`).
        <Table caption={title} dense className="[&_td]:px-2 [&_th]:px-2">
          <THead>
            <Tr>
              <Th>Símbolo</Th>
              <Th numeric>Precio</Th>
              <Th numeric>Cambio %</Th>
              {showVolume && (
                <Th numeric className={VOLUME_COLUMN}>
                  Volumen
                </Th>
              )}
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

/**
 * Los que más suben, los que más bajan y los más negociados.
 *
 * Cuántas columnas caben (medido con el CSS real; contenedor de 1280 px como máximo con el
 * margen de la página y huecos de 16 px entre paneles): cada tabla necesita 223 px como mínimo
 * (símbolo, precio y cambio) y la de "Más negociadas" 296 px con la columna de volumen (que bajo
 * 640 px va bajo el nombre). Lo que sobra lo absorbe la columna del símbolo, que recorta el nombre.
 * - Menos de 768 px: una columna (a 320 px el panel mide 288 px y la tabla 286).
 * - 768 a 1151 px: dos columnas (352 px por panel como mínimo) y "Más negociadas" ocupa la fila.
 * - Desde 1152 px (72rem): las tres en fila. A 1152 px cada panel mide 357 px (tabla de 355), así
 *   que "Más negociadas" aún deja unos 120 px al símbolo; a 1280 px o más son 400 px por panel.
 * Con 1024 px de ventana, tres columnas dejarían 315 px por panel y a 1100 px, 340 px: la tabla
 * de volumen cabría, pero el nombre no tendría sitio; por eso el salto está en 1152 px.
 */
export function Movers({ movers }: { movers: MarketMovers }) {
  return (
    <Section
      id="mercado-movers"
      title="Los que más se mueven"
      description="Entre las acciones y los ETF de EE.UU. con cotización."
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 min-[72rem]:grid-cols-3">
        <MoversPanel id="movers-suben" title="Más suben" items={movers.gainers} />
        <MoversPanel id="movers-bajan" title="Más bajan" items={movers.losers} />
        <MoversPanel
          id="movers-negociadas"
          title="Más negociadas"
          items={movers.mostActive}
          showVolume
          className="md:col-span-2 min-[72rem]:col-span-1"
        />
      </div>
    </Section>
  );
}
