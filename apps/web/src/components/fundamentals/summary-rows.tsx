import { supportsFundamentals } from '@invertir/shared';
import { KeyStatsRow } from '@/components/instrument/key-stats-row';
import { getFinancials, getFundamentals } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { NO_STORE, orNull } from './lib/load';
import { formatCompactAmount, formatFraction, formatMultiple } from './lib/format';
import { trailingEps } from './lib/statements';

/**
 * Filas de fundamentales para los datos clave del resumen de una acción: capitalización, P/E, BPA
 * de los últimos 12 meses y rentabilidad por dividendo, solo las que existan. Pedir el resumen
 * también pide la carga de los fundamentales, así que las demás pestañas estarán listas al llegar.
 *
 * Es un componente de servidor asíncrono pensado para ir dentro de `<Suspense>`: no retrasa el
 * resto de la página, y si la API falla o aún no hay datos no pinta nada.
 */
export async function FundamentalSummaryRows({
  symbol,
  type,
}: {
  symbol: string;
  type: Parameters<typeof supportsFundamentals>[0];
}) {
  if (!supportsFundamentals(type)) return null;

  // `getFundamentals` dispara la carga; los trimestres dan el BPA de 12 meses.
  const [overview, quarters] = await Promise.all([
    orNull(getFundamentals(symbol, NO_STORE)),
    orNull(getFinancials(symbol, { period: 'quarter', limit: 4 }, NO_STORE)),
  ]);

  const marketCap = overview?.profile?.marketCap;
  const pe = overview?.ratios?.pe ?? null;
  const dividendYield = overview?.ratios?.dividendYield ?? null;
  const eps = quarters ? trailingEps(quarters.rows) : null;

  return (
    <>
      {typeof marketCap === 'number' && (
        <KeyStatsRow label="Capitalización">{formatCompactAmount(marketCap)} USD</KeyStatsRow>
      )}
      {pe !== null && <KeyStatsRow label="P/E">{formatMultiple(pe)}</KeyStatsRow>}
      {eps !== null && (
        <KeyStatsRow label="BPA (12 meses)">{formatNumber(eps, { decimals: 2 })}</KeyStatsRow>
      )}
      {dividendYield !== null && (
        <KeyStatsRow label="Rentabilidad por dividendo">
          {formatFraction(dividendYield, { decimals: 2 })}
        </KeyStatsRow>
      )}
    </>
  );
}
