import type { FinnhubDateRange, FinnhubEarningsCalendar } from '@invertir/fundamentals';

/**
 * Lo que el worker usa de `FinnhubClient` para el calendario de resultados. El cliente real lo cumple
 * (es el mismo que usan los fundamentales y las noticias: una sola instancia por proceso); los tests
 * pasan uno falso.
 */
export interface EarningsCalendarSource {
  /**
   * Resultados de TODO el mercado de EE.UU. entre dos días UTC (ambos incluidos), ya limpios y sin
   * duplicados. `truncated` indica que llegaron al tope de filas de Finnhub y que faltan las primeras
   * fechas del rango.
   */
  getEarningsCalendar(range: FinnhubDateRange): Promise<FinnhubEarningsCalendar>;
}
