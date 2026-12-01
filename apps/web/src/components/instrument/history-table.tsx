import type { InstrumentType } from '@invertir/shared';
import { Card, PriceChange, TBody, THead, Table, Td, Th, Tr } from '@/components/ui';
import { formatPrice, formatSessionDate, formatVolume } from '@/lib/format';
import type { HistoryRow } from './lib/history';

export interface HistoryTableProps {
  /** Filas de la página, ya en el orden en que se muestran (las más recientes primero). */
  rows: readonly HistoryRow[];
  symbol: string;
  type: InstrumentType;
  /** Texto para lectores de pantalla (`<caption>`). */
  caption: string;
  /** Con volumen, añade la columna (se omite en divisas y cripto, donde todo es 0). */
  showVolume: boolean;
}

/**
 * Tabla de históricos: fecha de sesión (siempre en UTC), apertura, máximo, mínimo, cierre, cambio %
 * contra el cierre anterior y volumen. Los precios van sin divisa (la divisa se indica fuera de la
 * tabla) y con los decimales del instrumento.
 */
export function HistoryTable({ rows, symbol, type, caption, showVolume }: HistoryTableProps) {
  const price = (value: number) => formatPrice(value, undefined, { symbol, type });

  return (
    <Card padding="none">
      <Table caption={caption} dense>
        <THead>
          <Tr>
            <Th>Fecha</Th>
            <Th numeric>Apertura</Th>
            <Th numeric>Máximo</Th>
            <Th numeric>Mínimo</Th>
            <Th numeric>Cierre</Th>
            <Th numeric>Cambio %</Th>
            {showVolume && <Th numeric>Volumen</Th>}
          </Tr>
        </THead>
        <TBody>
          {rows.map((row) => (
            <Tr key={row.time} hoverable>
              <th scope="row" className="tabular px-3 py-2 text-left font-normal whitespace-nowrap">
                {formatSessionDate(row.time)}
              </th>
              <Td numeric>{price(row.open)}</Td>
              <Td numeric>{price(row.high)}</Td>
              <Td numeric>{price(row.low)}</Td>
              <Td numeric>{price(row.close)}</Td>
              <Td numeric>
                <PriceChange changePercent={row.changePercent} show="percent" arrow={false} />
              </Td>
              {showVolume && <Td numeric>{formatVolume(row.volume)}</Td>}
            </Tr>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}
