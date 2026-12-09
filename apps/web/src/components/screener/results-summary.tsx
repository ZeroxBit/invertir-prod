import { SCREENER_MAX_ROWS, type ScreenerResponse } from '@invertir/shared';
import { formatNumber, toDate } from '@/lib/format';
import { pricesAsOfText } from '@/lib/screener/format';

/** «3 quedan fuera porque les falta algún dato de estos filtros.» (con singular). */
export function missingDataText(count: number): string {
  return count === 1
    ? '1 queda fuera porque le falta algún dato de estos filtros.'
    : `${formatNumber(count)} quedan fuera porque les falta algún dato de estos filtros.`;
}

/**
 * El resumen sobre la tabla: «N de M valores», los que quedan fuera por falta de datos, la hora de
 * los precios (en la zona `timeZone`, la del navegador una vez montado) y, si la lista se recortó,
 * cuántos se muestran.
 */
export function ResultsSummary({
  response,
  timeZone,
}: {
  response: ScreenerResponse;
  timeZone: string;
}) {
  const { matched, universe, missingData, pricesAsOf, truncated } = response;
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="text-sm font-medium" data-testid="results-count">
        {formatNumber(matched)} de {formatNumber(universe)} valores
      </p>
      {missingData > 0 && (
        <p className="text-sm text-muted-foreground">{missingDataText(missingData)}</p>
      )}
      {truncated && (
        <p className="text-sm text-muted-foreground">
          Se muestran los {SCREENER_MAX_ROWS} primeros.
        </p>
      )}
      {pricesAsOf !== null && (
        <p className="text-xs text-muted-foreground">
          <time dateTime={toDate(pricesAsOf)?.toISOString()}>
            {pricesAsOfText(pricesAsOf, timeZone)}
          </time>
        </p>
      )}
    </div>
  );
}
