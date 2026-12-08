import { PORTFOLIO_CURRENCIES, type PortfolioCurrency } from '@invertir/shared';

/** Divisa base por defecto del portafolio. */
export const DEFAULT_PORTFOLIO_CURRENCY: PortfolioCurrency = 'USD';

/** Clave de `localStorage` donde se recuerda la divisa elegida. */
export const PORTFOLIO_CURRENCY_STORAGE_KEY = 'invertir.portafolio.moneda';

/** Nombre del parámetro de la URL (`/portafolio?moneda=MXN`). */
export const PORTFOLIO_CURRENCY_PARAM = 'moneda';

/** Lee una divisa base de un texto (parámetro de la URL o valor guardado); `null` si no es válida. */
export function parsePortfolioCurrency(value: unknown): PortfolioCurrency | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return (PORTFOLIO_CURRENCIES as readonly string[]).includes(code)
    ? (code as PortfolioCurrency)
    : null;
}

/** Divisa recordada en este navegador, o `null` (sin guardar, valor raro o `localStorage` bloqueado). */
export function readStoredCurrency(): PortfolioCurrency | null {
  try {
    return parsePortfolioCurrency(window.localStorage.getItem(PORTFOLIO_CURRENCY_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Recuerda la divisa elegida; si no se puede guardar, no pasa nada. */
export function storeCurrency(currency: PortfolioCurrency): void {
  try {
    window.localStorage.setItem(PORTFOLIO_CURRENCY_STORAGE_KEY, currency);
  } catch {
    // Almacenamiento no disponible: la elección vale mientras dure la página.
  }
}

/** Pone la divisa en la URL actual (`?moneda=MXN`) sin recargar ni añadir una entrada al historial. */
export function writeCurrencyToUrl(currency: PortfolioCurrency): void {
  const url = new URL(window.location.href);
  url.searchParams.set(PORTFOLIO_CURRENCY_PARAM, currency);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}
