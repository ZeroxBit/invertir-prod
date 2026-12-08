import { Card, Table, TBody, Td, Th, THead, Tr, cx } from '@/components/ui';
import { formatSessionDate } from '@/lib/format';
import { formatStatementValue } from './lib/format';
import type { StatementTableData } from './lib/statements';

/** Partidas que son totales o subtotales: van en negrita. */
const TOTALS: ReadonlySet<string> = new Set([
  'grossProfit',
  'operatingIncome',
  'netIncome',
  'totalCurrentAssets',
  'totalAssets',
  'totalCurrentLiabilities',
  'totalLiabilities',
  'equity',
  'operatingCashFlow',
  'freeCashFlow',
]);

export const DERIVED_NOTE = 'Calculado a partir de los acumulados';

export interface StatementTableProps {
  data: StatementTableData;
  /** Título de la tabla para lectores de pantalla ("Estado de resultados anual de AAPL"). */
  caption: string;
}

/**
 * Tabla de un estado financiero: las partidas en filas y los periodos en columnas, el más
 * reciente a la izquierda. La primera columna (la de las partidas) queda fija al desplazar en
 * horizontal. Importes en millones; por acción, con 2 decimales; sin dato, "—". Los periodos
 * calculados (cuarto trimestre o resta de acumulados) llevan un asterisco.
 */
export function StatementTable({ data, caption }: StatementTableProps) {
  const { columns, lines } = data;

  return (
    <Card padding="none">
      <Table caption={caption} dense>
        <THead>
          <Tr>
            <th
              scope="col"
              className="sticky left-0 z-10 min-w-48 border-r bg-surface-muted px-3 py-2 text-left text-xs font-medium text-muted-foreground"
            >
              Partida
            </th>
            {columns.map((column) => (
              <Th key={column.key} numeric className="min-w-24">
                <span className="block text-foreground">
                  {column.label}
                  {column.derived && (
                    <>
                      <span aria-hidden="true" title={DERIVED_NOTE}>
                        *
                      </span>
                      <span className="sr-only"> ({DERIVED_NOTE.toLowerCase()})</span>
                    </>
                  )}
                </span>
                <span className="block font-normal">{formatSessionDate(column.periodEnd)}</span>
              </Th>
            ))}
          </Tr>
        </THead>
        <TBody>
          {lines.map((line) => (
            <Tr key={line.item.key}>
              <th
                scope="row"
                className={cx(
                  'sticky left-0 z-10 border-r bg-surface px-3 py-1.5 text-left text-sm',
                  TOTALS.has(line.item.key) ? 'font-semibold' : 'font-normal',
                )}
              >
                {line.item.label}
              </th>
              {line.values.map((value, index) => (
                <Td
                  key={columns[index]?.key ?? index}
                  numeric
                  className={cx(
                    TOTALS.has(line.item.key) && 'font-semibold',
                    value === null && 'text-muted-foreground',
                  )}
                >
                  {formatStatementValue(value, line.item.unit, data.millionsDecimals)}
                </Td>
              ))}
            </Tr>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}
