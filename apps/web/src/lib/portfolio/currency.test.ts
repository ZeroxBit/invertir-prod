// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PORTFOLIO_CURRENCY,
  PORTFOLIO_CURRENCY_STORAGE_KEY,
  parsePortfolioCurrency,
  readStoredCurrency,
  storeCurrency,
  writeCurrencyToUrl,
} from './currency';

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/portafolio');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('parsePortfolioCurrency', () => {
  it('acepta USD y MXN en cualquier caja', () => {
    expect(parsePortfolioCurrency('USD')).toBe('USD');
    expect(parsePortfolioCurrency('mxn')).toBe('MXN');
    expect(parsePortfolioCurrency(' Mxn ')).toBe('MXN');
  });

  it('rechaza lo demás', () => {
    expect(parsePortfolioCurrency('EUR')).toBeNull();
    expect(parsePortfolioCurrency('')).toBeNull();
    expect(parsePortfolioCurrency(null)).toBeNull();
    expect(parsePortfolioCurrency(undefined)).toBeNull();
    expect(parsePortfolioCurrency(5)).toBeNull();
  });

  it('el dólar es la divisa por defecto', () => {
    expect(DEFAULT_PORTFOLIO_CURRENCY).toBe('USD');
  });
});

describe('divisa recordada', () => {
  it('se guarda y se lee', () => {
    expect(readStoredCurrency()).toBeNull();
    storeCurrency('MXN');
    expect(window.localStorage.getItem(PORTFOLIO_CURRENCY_STORAGE_KEY)).toBe('MXN');
    expect(readStoredCurrency()).toBe('MXN');
  });

  it('un valor raro guardado se ignora', () => {
    window.localStorage.setItem(PORTFOLIO_CURRENCY_STORAGE_KEY, 'EUR');
    expect(readStoredCurrency()).toBeNull();
  });

  it('si el almacenamiento está bloqueado, ni lee ni guarda pero no falla', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('bloqueado');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('bloqueado');
    });
    expect(readStoredCurrency()).toBeNull();
    expect(() => storeCurrency('MXN')).not.toThrow();
  });
});

describe('writeCurrencyToUrl', () => {
  it('pone ?moneda= sin recargar ni añadir entradas al historial', () => {
    const before = window.history.length;
    writeCurrencyToUrl('MXN');
    expect(window.location.search).toBe('?moneda=MXN');
    expect(window.location.pathname).toBe('/portafolio');
    expect(window.history.length).toBe(before);
  });

  it('conserva los otros parámetros y reemplaza el valor anterior', () => {
    window.history.replaceState(null, '', '/portafolio?otro=1&moneda=USD#seccion');
    writeCurrencyToUrl('MXN');
    expect(window.location.search).toBe('?otro=1&moneda=MXN');
    expect(window.location.hash).toBe('#seccion');
  });
});
