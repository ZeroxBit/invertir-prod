import type { OscillatorRow } from '@invertir/shared';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui';
import { formatOscillatorValue } from './lib/format';
import { SignalBadge } from './signal-badge';

export interface OscillatorsTableProps {
  rows: readonly OscillatorRow[];
  caption: string;
}

/**
 * Osciladores e indicadores de tendencia y volatilidad: nombre con sus parámetros, valor (2
 * decimales) y señal, con la nota cuando la hay ("Sobrecompra", "Volatilidad alta"…). "Sin datos"
 * si no hay velas suficientes; "Sin señal" para el indicador que tiene valor pero no da señal (ATR).
 */
export function OscillatorsTable({ rows, caption }: OscillatorsTableProps) {
  return (
    <Table caption={caption}>
      <THead>
        <Tr>
          <Th>Indicador</Th>
          <Th numeric>Valor</Th>
          <Th numeric>Señal</Th>
        </Tr>
      </THead>
      <TBody>
        {rows.map((row) => (
          <Tr key={row.id}>
            <th scope="row" className="px-3 py-2 text-left font-medium whitespace-nowrap">
              {row.name}
            </th>
            <Td numeric>{formatOscillatorValue(row.value)}</Td>
            <Td numeric>
              <div className="flex flex-col items-end gap-1">
                <SignalBadge
                  signal={row.signal}
                  fallback={row.value === null ? 'Sin datos' : 'Sin señal'}
                />
                {row.note && <span className="text-xs text-muted-foreground">{row.note}</span>}
              </div>
            </Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}
