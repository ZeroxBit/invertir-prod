import type {
  EarningsCalendarItem,
  EarningsCalendarResponse,
  EarningsCalendarState,
} from '@invertir/shared';

/** Una empresa del calendario de prueba, con estimaciones y sin resultados; cada campo se puede cambiar. */
export function makeEarning(
  symbol: string,
  overrides: Partial<EarningsCalendarItem> = {},
): EarningsCalendarItem {
  return {
    symbol,
    date: '2026-12-09',
    hour: 'amc',
    fiscalYear: 2027,
    fiscalQuarter: 2,
    epsEstimate: 1.2,
    epsActual: null,
    revenueEstimate: 5_000_000_000,
    revenueActual: null,
    instrument: { name: `${symbol} Inc.`, type: 'stock' },
    mine: false,
    ...overrides,
  };
}

/** Estado de descarga de prueba: con datos y sin descarga en marcha. */
export function makeCalendarState(
  overrides: Partial<EarningsCalendarState> = {},
): EarningsCalendarState {
  return {
    status: 'ready',
    message: null,
    updatedAt: '2026-12-09T12:30:00.000Z',
    refreshing: false,
    ...overrides,
  };
}

/**
 * Respuesta de prueba de la semana del lunes 7 al domingo 13 de diciembre de 2026, con datos desde
 * el 18 de noviembre hasta el 8 de marzo (la ventana que descarga el worker).
 */
export function makeCalendar(
  items: EarningsCalendarItem[],
  overrides: Partial<EarningsCalendarResponse> = {},
): EarningsCalendarResponse {
  return {
    from: '2026-12-07',
    to: '2026-12-13',
    items,
    coverage: { from: '2026-11-18', to: '2027-03-09' },
    state: makeCalendarState(),
    ...overrides,
  };
}

/** Respuesta de un calendario que todavía no se descargó nunca. */
export function makeEmptyDownload(
  state: Partial<EarningsCalendarState> = {},
): EarningsCalendarResponse {
  return makeCalendar([], {
    coverage: { from: null, to: null },
    state: makeCalendarState({ status: 'loading', refreshing: true, updatedAt: null, ...state }),
  });
}
