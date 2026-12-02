import type { InstrumentType, PivotRow } from '@invertir/shared';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { NO_VALUE, formatPrice } from '@/lib/format';

export interface PivotsTableProps {
  rows: readonly PivotRow[];
  symbol: string;
  type: InstrumentType;
  caption: string;
}

/** Columnas de niveles, de menor a mayor. DeMark solo tiene S1, pivote y R1. */
const LEVELS = [
  ['s3', 'S3'],
  ['s2', 'S2'],
  ['s1', 'S1'],
  ['pivot', 'Pivote'],
  ['r1', 'R1'],
  ['r2', 'R2'],
  ['r3', 'R3'],
] as const;

/**
 * Puntos pivote por método (clásico, Fibonacci, Camarilla, Woodie y DeMark): tres soportes, el
 * pivote y tres resistencias, con "—" donde el método no tiene ese nivel (DeMark). Se calculan con
 * la última vela cerrada de la temporalidad.
 */
export function PivotsTable({ rows, symbol, type, caption }: PivotsTableProps) {
  return (
    <Table caption={caption}>
      <THead>
        <Tr>
          <Th>Método</Th>
          {LEVELS.map(([key, label]) => (
            <Th key={key} numeric>
              {label}
            </Th>
          ))}
        </Tr>
      </THead>
      <TBody>
        {rows.map((row) => (
          <Tr key={row.method}>
            <th scope="row" className="px-3 py-2 text-left font-medium whitespace-nowrap">
              {row.label}
            </th>
            {LEVELS.map(([key]) => {
              const value = row[key];
              return (
                <Td key={key} numeric className={key === 'pivot' ? 'font-semibold' : undefined}>
                  {value === undefined ? NO_VALUE : formatPrice(value, undefined, { symbol, type })}
                </Td>
              );
            })}
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}
