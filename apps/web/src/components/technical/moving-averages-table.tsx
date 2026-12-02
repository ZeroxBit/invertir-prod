import type { InstrumentType, MovingAverageReading, MovingAverageRow } from '@invertir/shared';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { formatPrice } from '@/lib/format';
import { SignalBadge } from './signal-badge';

export interface MovingAveragesTableProps {
  rows: readonly MovingAverageRow[];
  symbol: string;
  type: InstrumentType;
  caption: string;
}

/** Valor de una media (con los decimales del activo) y su señal, o "Sin datos". */
function Reading({
  reading,
  symbol,
  type,
}: {
  reading: MovingAverageReading;
  symbol: string;
  type: InstrumentType;
}) {
  return (
    <div className="flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:justify-end sm:gap-2">
      <span>{formatPrice(reading.value, undefined, { symbol, type })}</span>
      <SignalBadge signal={reading.signal} />
    </div>
  );
}

/**
 * Medias móviles: una fila por periodo con la media simple (SMA) y la exponencial (EMA), cada una
 * con su valor y su señal (compra si el precio está por encima, venta si está por debajo).
 */
export function MovingAveragesTable({ rows, symbol, type, caption }: MovingAveragesTableProps) {
  return (
    <Table caption={caption}>
      <THead>
        <Tr>
          <Th>Periodo</Th>
          <Th numeric>Simple (SMA)</Th>
          <Th numeric>Exponencial (EMA)</Th>
        </Tr>
      </THead>
      <TBody>
        {rows.map((row) => (
          <Tr key={row.period}>
            <th scope="row" className="px-3 py-2 text-left font-medium whitespace-nowrap">
              MA{row.period}
            </th>
            <Td numeric>
              <Reading reading={row.simple} symbol={symbol} type={type} />
            </Td>
            <Td numeric>
              <Reading reading={row.exponential} symbol={symbol} type={type} />
            </Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}
