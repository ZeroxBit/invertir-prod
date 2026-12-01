import { describe, expect, it } from 'vitest';
import {
  HISTORY_SHORTCUTS,
  PAGE_SIZE,
  activeShortcut,
  historyHref,
  parseHistoryParams,
  shortcutPeriod,
} from './history-params';

const TODAY = '2026-12-01';

describe('parseHistoryParams', () => {
  it('sin parámetros: diario, los últimos 3 meses hasta hoy y la página 1', () => {
    expect(parseHistoryParams({}, TODAY)).toEqual({
      interval: '1d',
      from: '2026-09-01',
      to: '2026-12-01',
      page: 1,
      invalid: false,
    });
  });

  it('respeta unos parámetros válidos', () => {
    expect(
      parseHistoryParams(
        { interval: '1w', from: '2025-01-15', to: '2025-06-30', page: '3' },
        TODAY,
      ),
    ).toEqual({ interval: '1w', from: '2025-01-15', to: '2025-06-30', page: 3, invalid: false });
  });

  it('acepta los tres intervalos y distingue 1w de 1W y 1m de 1M', () => {
    for (const interval of ['1d', '1w', '1M']) {
      expect(parseHistoryParams({ interval }, TODAY)).toMatchObject({ interval, invalid: false });
    }
    for (const interval of ['1W', '1m', '5m', 'daily', 'D']) {
      expect(parseHistoryParams({ interval }, TODAY)).toMatchObject({
        interval: '1d',
        invalid: true,
      });
    }
  });

  it('solo from: termina hoy; solo to: empieza 3 meses antes', () => {
    expect(parseHistoryParams({ from: '2026-01-01' }, TODAY)).toMatchObject({
      from: '2026-01-01',
      to: TODAY,
      invalid: false,
    });
    expect(parseHistoryParams({ to: '2026-06-30' }, TODAY)).toMatchObject({
      from: '2026-03-30',
      to: '2026-06-30',
      invalid: false,
    });
  });

  it('descarta las fechas inválidas y usa las de por defecto', () => {
    expect(parseHistoryParams({ from: '2026-02-30', to: 'ayer' }, TODAY)).toEqual({
      interval: '1d',
      from: '2026-09-01',
      to: TODAY,
      page: 1,
      invalid: true,
    });
    expect(parseHistoryParams({ from: '01/12/2026' }, TODAY)).toMatchObject({ invalid: true });
  });

  it('un from posterior a to vuelve al periodo por defecto', () => {
    expect(parseHistoryParams({ from: '2026-06-01', to: '2026-01-01' }, TODAY)).toMatchObject({
      from: '2026-09-01',
      to: TODAY,
      invalid: true,
    });
  });

  it('from igual a to es válido (un solo día)', () => {
    expect(parseHistoryParams({ from: '2026-06-01', to: '2026-06-01' }, TODAY)).toMatchObject({
      from: '2026-06-01',
      to: '2026-06-01',
      invalid: false,
    });
  });

  it.each(['0', '-1', '1.5', 'abc', '99999999', ' 2'])('page=%j no es válida', (page) => {
    expect(parseHistoryParams({ page }, TODAY)).toMatchObject({ page: 1, invalid: true });
  });

  it('con una clave repetida toma el primer valor', () => {
    expect(parseHistoryParams({ interval: ['1M', '1w'], page: ['2', '5'] }, TODAY)).toMatchObject({
      interval: '1M',
      page: 2,
    });
  });

  it('un parámetro vacío es como si faltara (el formulario envía vacíos)', () => {
    expect(parseHistoryParams({ interval: '', from: '', to: '', page: '' }, TODAY)).toMatchObject({
      interval: '1d',
      from: '2026-09-01',
      to: TODAY,
      page: 1,
      invalid: false,
    });
  });

  it('el tamaño de página es de 50 filas', () => {
    expect(PAGE_SIZE).toBe(50);
  });
});

describe('atajos de periodo', () => {
  it('terminan hoy y empiezan hace 1, 3, 12 y 60 meses; Máx, desde el principio', () => {
    expect(HISTORY_SHORTCUTS.map((s) => s.label)).toEqual(['1M', '3M', '1A', '5A', 'Máx']);
    expect(shortcutPeriod('1M', TODAY)).toEqual({ from: '2026-11-01', to: TODAY });
    expect(shortcutPeriod('3M', TODAY)).toEqual({ from: '2026-09-01', to: TODAY });
    expect(shortcutPeriod('1A', TODAY)).toEqual({ from: '2025-12-01', to: TODAY });
    expect(shortcutPeriod('5A', TODAY)).toEqual({ from: '2021-12-01', to: TODAY });
    expect(shortcutPeriod('MAX', TODAY)).toEqual({ from: '1970-01-01', to: TODAY });
  });

  it('el periodo por defecto es el atajo 3M', () => {
    expect(activeShortcut(parseHistoryParams({}, TODAY), TODAY)).toBe('3M');
  });

  it('detecta el atajo activo o ninguno', () => {
    expect(activeShortcut({ from: '2025-12-01', to: TODAY }, TODAY)).toBe('1A');
    expect(activeShortcut({ from: '1970-01-01', to: TODAY }, TODAY)).toBe('MAX');
    expect(activeShortcut({ from: '2026-01-01', to: TODAY }, TODAY)).toBeNull();
    expect(activeShortcut({ from: '2025-12-01', to: '2026-11-30' }, TODAY)).toBeNull();
  });

  it('un atajo es un parámetro válido y vuelve igual al analizarlo', () => {
    for (const { id } of HISTORY_SHORTCUTS) {
      const period = shortcutPeriod(id, TODAY);
      expect(parseHistoryParams({ interval: '1w', ...period }, TODAY)).toMatchObject({
        ...period,
        invalid: false,
      });
    }
  });
});

describe('historyHref', () => {
  const params = { interval: '1w', from: '2026-01-01', to: '2026-12-01', page: 1 } as const;

  it('lleva interval, from y to; page solo si no es la 1', () => {
    expect(historyHref('AAPL', params)).toBe(
      '/instrumento/AAPL/historicos?interval=1w&from=2026-01-01&to=2026-12-01',
    );
    expect(historyHref('AAPL', { ...params, page: 3 })).toBe(
      '/instrumento/AAPL/historicos?interval=1w&from=2026-01-01&to=2026-12-01&page=3',
    );
  });

  it('el símbolo va como slug (EUR/USD → EUR_USD) y la URL vuelve a dar los mismos parámetros', () => {
    const href = historyHref('EUR/USD', { ...params, interval: '1M', page: 2 });
    expect(href.startsWith('/instrumento/EUR_USD/historicos?')).toBe(true);

    const query = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(parseHistoryParams(query, TODAY)).toEqual({
      interval: '1M',
      from: '2026-01-01',
      to: '2026-12-01',
      page: 2,
      invalid: false,
    });
  });
});
