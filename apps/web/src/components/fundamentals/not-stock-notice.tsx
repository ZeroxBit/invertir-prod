import { Card } from '@/components/ui';

/**
 * Aviso de las pestañas de fundamentales en un instrumento que no es una acción (ETF, divisa,
 * cripto…): no presentan estados financieros. No es un error, solo se explica.
 */
export function NotStockNotice() {
  return (
    <Card role="note" className="py-10 text-center">
      <p className="font-medium">Solo las acciones presentan datos fundamentales</p>
      <p className="mx-auto mt-1 max-w-xl text-sm text-muted-foreground">
        Los ETF, las divisas y las criptomonedas no publican estados financieros, ratios ni
        resultados trimestrales.
      </p>
    </Card>
  );
}
