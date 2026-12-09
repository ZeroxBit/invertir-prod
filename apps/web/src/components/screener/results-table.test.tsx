// @vitest-environment jsdom
import {
  getScreenerField,
  parseScreenerParams,
  type ScreenerQuery,
  type ScreenerView,
} from '@invertir/shared';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeEmptyRow, makeRow } from '@/lib/screener/test-fixtures';
import { ResultsTable } from './results-table';

/** Encabezado de «Desde el máximo»: es el nombre del campo en `@invertir/shared`, no un texto propio. */
const FROM_HIGH = getScreenerField('distanceFromHigh').label;

afterEach(cleanup);

const NBSP = ' ';

const queryOf = (search = ''): ScreenerQuery =>
  parseScreenerParams(new URLSearchParams(search)).query;

function renderTable(
  rows = [makeRow('AAPL')],
  {
    view = 'resumen',
    search = '',
    timeZone = 'UTC',
  }: { view?: ScreenerView; search?: string; timeZone?: string } = {},
) {
  return render(
    <ResultsTable rows={rows} view={view} query={queryOf(search)} timeZone={timeZone} />,
  );
}

const headers = () =>
  screen.getAllByRole('columnheader').map((header) => header.textContent?.replace(/[▲▼]/g, ''));
const row = (symbol: string) => {
  const element = document.querySelector(`tr[data-symbol="${symbol}"]`);
  if (!element) throw new Error(`No hay fila de ${symbol}`);
  return element as HTMLElement;
};
const cells = (symbol: string) =>
  within(row(symbol))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('vistas', () => {
  it('Resumen: símbolo y nombre, precio con su divisa, cambio %, volumen, capitalización, P/E y minigráfico de 30 sesiones', () => {
    renderTable([makeRow('AAPL', { name: 'Apple Inc.' })]);

    expect(headers()).toEqual([
      'Símbolo',
      'Precio',
      'Cambio %',
      'Volumen',
      'Capitalización',
      'P/E',
      'Últimas 30 sesiones',
    ]);
    const rowHeader = within(row('AAPL')).getByRole('rowheader');
    expect(rowHeader.textContent).toContain('AAPL');
    expect(rowHeader.textContent).toContain('Apple Inc.');
    // Después del símbolo: precio, cambio, volumen, capitalización, P/E y el minigráfico (solo texto accesible).
    const [price, change, volume, cap, pe, spark] = cells('AAPL');
    expect(price).toBe(`USD${NBSP}150.25`);
    expect(change).toContain('+1.25%');
    expect(volume).toBe(`52.3${NBSP}M`);
    expect(cap).toBe(`USD 2.5${NBSP}B`);
    expect(pe).toBe('28.4');
    expect(spark).toContain('Últimas 6 sesiones');
    expect(within(row('AAPL')).getByTitle('USD 2,500,000,000,000')).toBeTruthy();
  });

  it('Fundamentales: símbolo, industria, capitalización, P/E y rendimiento por dividendo', () => {
    renderTable([makeRow('AAPL', { industry: 'Technology', dividendYield: 0.55 })], {
      view: 'fundamentales',
    });

    expect(headers()).toEqual([
      'Símbolo',
      'Industria',
      'Capitalización',
      'P/E',
      'Rend. por dividendo',
    ]);
    expect(cells('AAPL')).toEqual(['Technology', `USD 2.5${NBSP}B`, '28.4', '0.55%']);
  });

  it('Técnico: símbolo, precio, RSI, frente a las medias de 50 y 200 y desde el máximo de 52 semanas', () => {
    renderTable(
      [
        makeRow('AAPL', {
          price: 150,
          sma50: 145,
          sma200: 160,
          aboveSma50: true,
          aboveSma200: false,
        }),
      ],
      {
        view: 'tecnico',
      },
    );

    expect(headers()).toEqual([
      'Símbolo',
      'Precio',
      'RSI (14)',
      'Frente a la media de 50',
      'Frente a la media de 200',
      FROM_HIGH,
    ]);
    const [price, rsi, sma50, sma200, high] = cells('AAPL');
    expect(price).toBe(`USD${NBSP}150.00`);
    expect(rsi).toBe('55.2');
    expect(sma50).toBe('Encima+3.4%');
    expect(sma200).toBe('Debajo-6.3%');
    expect(high).toBe('-16.53%');
  });

  it('Rendimiento: símbolo, 1 mes, 3 meses, 1 año y minigráfico', () => {
    renderTable([makeRow('AAPL', { perf1m: 3.2, perf3m: -8.4, perf1y: 21.7 })], {
      view: 'rendimiento',
    });

    expect(headers()).toEqual(['Símbolo', '1 mes', '3 meses', '1 año', 'Últimas 30 sesiones']);
    const [m1, m3, y1, spark] = cells('AAPL');
    expect(m1).toContain('+3.20%');
    expect(m3).toContain('-8.40%');
    expect(y1).toContain('+21.70%');
    expect(spark).toContain('sesiones');
  });

  it('el color acompaña a un texto para lectores de pantalla (sube y baja)', () => {
    renderTable([makeRow('AAPL', { perf1m: 3.2, perf3m: -8.4 })], { view: 'rendimiento' });

    // 1 mes y 1 año suben (el 1 año de la fila de prueba es +21,7 %); 3 meses baja.
    expect(within(row('AAPL')).getAllByText('Sube:', { exact: false })).toHaveLength(2);
    expect(within(row('AAPL')).getAllByText('Baja:', { exact: false })).toHaveLength(1);
  });

  it.each([
    ['resumen', 6],
    ['fundamentales', 4],
    ['tecnico', 5],
    ['rendimiento', 4],
  ] as const)(
    'en %s los valores vacíos se muestran como «—» en todas las columnas',
    (view, count) => {
      renderTable([makeEmptyRow('NEW')], { view });

      expect(cells('NEW')).toEqual(Array.from({ length: count }, () => '—'));
    },
  );

  it('un valor con datos a medias solo pone «—» en lo que falta', () => {
    renderTable([makeRow('AAPL', { pe: null, marketCap: null, sparkline: [] })]);

    const [price, , , cap, pe, spark] = cells('AAPL');
    expect(price).toBe(`USD${NBSP}150.25`);
    expect([cap, pe, spark]).toEqual(['—', '—', '—']);
  });
});

describe('símbolo', () => {
  it('enlaza a la ficha del instrumento', () => {
    renderTable([makeRow('BRK.B')]);

    expect(screen.getByRole('link', { name: 'BRK.B' }).getAttribute('href')).toBe(
      '/instrumento/BRK.B',
    );
  });

  it('lleva la estrella con su texto accesible solo si el valor es mío', () => {
    renderTable([makeRow('AAPL', { mine: true }), makeRow('MSFT')]);

    expect(within(row('AAPL')).getByText('Uno de tus valores')).toBeTruthy();
    expect(within(row('MSFT')).queryByText('Uno de tus valores')).toBeNull();
  });

  it('EXUS.DE (Xetra, euros): precio en EUR y «Cierre diario»', () => {
    renderTable([
      makeRow('EXUS.DE', {
        name: 'Xtrackers MSCI World ex USA UCITS ETF 1C',
        type: 'etf',
        exchange: 'XETRA',
        currency: 'EUR',
        price: 40.54,
        dailyOnly: true,
      }),
    ]);

    expect(cells('EXUS.DE')[0]).toBe(`EUR${NBSP}40.54`);
    expect(within(row('EXUS.DE')).getByText('Cierre diario')).toBeTruthy();
  });

  it('«Cierre diario» solo en las filas con dailyOnly, sin mirar el tipo ni la bolsa', () => {
    renderTable([
      makeRow('CSPX.L', { type: 'etf', exchange: 'LSE', currency: 'USD', dailyOnly: true }),
      makeRow('SPY', { type: 'etf', exchange: 'NYSE Arca' }),
      // Un ETF de Londres que la API no marca como diario no lleva la etiqueta.
      makeRow('ETFX.L', { type: 'etf', exchange: 'LSE', dailyOnly: false }),
      makeRow('AAPL'),
    ]);

    expect(within(row('CSPX.L')).getByText('Cierre diario')).toBeTruthy();
    expect(within(row('SPY')).queryByText('Cierre diario')).toBeNull();
    expect(within(row('ETFX.L')).queryByText('Cierre diario')).toBeNull();
    expect(within(row('AAPL')).queryByText('Cierre diario')).toBeNull();
  });

  it('el símbolo es la cabecera de la fila y queda fijo al desplazar la tabla', () => {
    renderTable();

    const rowHeader = within(row('AAPL')).getByRole('rowheader');
    expect(rowHeader.className).toContain('sticky');
    expect(rowHeader.className).toContain('left-0');
    expect(screen.getByRole('columnheader', { name: /^Símbolo/ }).className).toContain('sticky');
  });
});

describe('precio de una sesión anterior', () => {
  it('la fila lleva un aviso discreto con title «Precio del D mmm»', () => {
    renderTable([
      makeRow('OLD', { stale: true, quotedAt: '2026-12-08T20:59:00.000Z' }),
      makeRow('NEW'),
    ]);

    const mark = within(row('OLD')).getByTestId('stale-price');
    expect(mark.getAttribute('title')).toBe('Precio del 8 dic');
    expect(within(mark).getByText('Precio del 8 dic')).toBeTruthy();
    expect(within(row('NEW')).queryByTestId('stale-price')).toBeNull();
  });

  it('el día sale de la zona del navegador (y el de una sesión, en UTC)', () => {
    // 03:00 UTC del 9: en Lima (UTC-5) todavía es el 8.
    renderTable([makeRow('OLD', { stale: true, quotedAt: '2026-12-09T03:00:00.000Z' })], {
      timeZone: 'America/Lima',
    });
    expect(screen.getByTestId('stale-price').getAttribute('title')).toBe('Precio del 8 dic');
    cleanup();

    renderTable([makeRow('OLD', { stale: true, quotedAt: '2026-12-09T00:00:00.000Z' })], {
      timeZone: 'America/Lima',
    });
    expect(screen.getByTestId('stale-price').getAttribute('title')).toBe('Precio del 9 dic');
  });

  it('también sale en las vistas sin precio', () => {
    renderTable([makeRow('OLD', { stale: true })], { view: 'rendimiento' });

    expect(screen.getByTestId('stale-price')).toBeTruthy();
  });
});

describe('RSI', () => {
  const rsiCell = (value: number | null) => {
    cleanup();
    renderTable([makeRow('AAPL', { rsi: value })], { view: 'tecnico' });
    return within(row('AAPL')).getAllByRole('cell')[1] as HTMLElement;
  };

  it('por debajo de 30 se resalta como sobreventa, con texto además del color', () => {
    const cell = rsiCell(24.3);

    expect(cell.textContent).toBe('24.3 Sobreventa');
    expect(cell.querySelector('[title^="Sobreventa"]')?.className).toContain('text-positive');
  });

  it('por encima de 70 se resalta como sobrecompra', () => {
    const cell = rsiCell(78.9);

    expect(cell.textContent).toBe('78.9 Sobrecompra');
    expect(cell.querySelector('[title^="Sobrecompra"]')?.className).toContain('text-negative');
  });

  it('entre 30 y 70, incluidos los extremos, va sin resaltar', () => {
    for (const value of [30, 55.2, 70]) {
      const cell = rsiCell(value);
      expect(cell.querySelector('[title]')).toBeNull();
      expect(cell.textContent).toBe(value.toFixed(1));
    }
  });
});

describe('frente a las medias', () => {
  it('la insignia dice «Encima» o «Debajo» y sin media queda «—»', () => {
    renderTable(
      [
        makeRow('UP', { aboveSma50: true, aboveSma200: true }),
        makeRow('DOWN', { aboveSma50: false, aboveSma200: false }),
        makeRow('NONE', { aboveSma50: null, sma50: null, aboveSma200: null, sma200: null }),
      ],
      { view: 'tecnico' },
    );

    expect(within(row('UP')).getAllByText('Encima')).toHaveLength(2);
    expect(within(row('DOWN')).getAllByText('Debajo')).toHaveLength(2);
    expect(cells('NONE').slice(2, 4)).toEqual(['—', '—']);
  });

  it('las insignias llevan colores distintos y el texto', () => {
    renderTable([makeRow('AAPL', { aboveSma50: true, aboveSma200: false })], { view: 'tecnico' });

    expect(screen.getByText('Encima').className).toContain('text-positive');
    expect(screen.getByText('Debajo').className).toContain('text-negative');
  });
});

describe('orden', () => {
  const link = (name: string) => screen.getByRole('link', { name });
  const header = (name: RegExp) => screen.getByRole('columnheader', { name });

  it('la cabecera de la columna ordenada lleva aria-sort y la flecha; las demás no', () => {
    renderTable([makeRow('AAPL')]);

    // Por defecto: capitalización de mayor a menor.
    expect(header(/^Capitalización/).getAttribute('aria-sort')).toBe('descending');
    expect(header(/^Capitalización/).textContent).toBe('Capitalización▼');
    expect(header(/^Precio/).hasAttribute('aria-sort')).toBe(false);
    expect(header(/^P\/E/).hasAttribute('aria-sort')).toBe(false);
  });

  it('con orden=rsi&dir=asc la columna RSI sale ascendente', () => {
    renderTable([makeRow('AAPL')], { view: 'tecnico', search: 'orden=rsi&dir=asc&vista=tecnico' });

    expect(header(/^RSI/).getAttribute('aria-sort')).toBe('ascending');
    expect(header(/^RSI/).textContent).toBe('RSI (14)▲');
    expect(header(/^Precio/).hasAttribute('aria-sort')).toBe(false);
  });

  it('las cabeceras ordenables son enlaces que cambian orden y dir en la URL', () => {
    renderTable([makeRow('AAPL')], { search: 'pe_max=30' });

    // Columna nueva: su dirección por defecto (cifras de mayor a menor, texto de la A a la Z).
    expect(link('Precio').getAttribute('href')).toBe('/screener?pe_max=30&orden=precio');
    expect(link('Símbolo').getAttribute('href')).toBe('/screener?pe_max=30&orden=simbolo');
    // La columna activa invierte la dirección.
    expect(link('Capitalización').getAttribute('href')).toBe('/screener?pe_max=30&dir=asc');
  });

  it('pulsar la columna activa otra vez la deja como estaba (ida y vuelta)', () => {
    renderTable([makeRow('AAPL')], { search: 'orden=precio' });
    expect(link('Precio').getAttribute('href')).toBe('/screener?orden=precio&dir=asc');
    cleanup();

    renderTable([makeRow('AAPL')], { search: 'orden=precio&dir=asc' });
    expect(link('Precio').getAttribute('href')).toBe('/screener?orden=precio');
  });

  it('el enlace conserva la vista', () => {
    renderTable([makeRow('AAPL')], { view: 'tecnico', search: 'vista=tecnico' });

    expect(link('RSI (14)').getAttribute('href')).toBe('/screener?orden=rsi&vista=tecnico');
  });

  it('las columnas que no se pueden ordenar no son enlaces', () => {
    renderTable([makeRow('AAPL')], { view: 'tecnico' });

    for (const name of [/^Frente a la media de 50/, /^Frente a la media de 200/]) {
      expect(within(header(name)).queryByRole('link')).toBeNull();
    }
    cleanup();
    renderTable([makeRow('AAPL')], { view: 'fundamentales' });
    expect(within(header(/^Industria/)).queryByRole('link')).toBeNull();
    cleanup();
    renderTable([makeRow('AAPL')], { view: 'rendimiento' });
    expect(within(header(/^Últimas 30 sesiones/)).queryByRole('link')).toBeNull();
  });

  it('todas las columnas con campo de orden de cada vista son enlaces', () => {
    const expected: Record<ScreenerView, string[]> = {
      resumen: ['Símbolo', 'Precio', 'Cambio %', 'Volumen', 'Capitalización', 'P/E'],
      fundamentales: ['Símbolo', 'Capitalización', 'P/E', 'Rend. por dividendo'],
      tecnico: ['Símbolo', 'Precio', 'RSI (14)', FROM_HIGH],
      rendimiento: ['Símbolo', '1 mes', '3 meses', '1 año'],
    };
    for (const [view, names] of Object.entries(expected) as [ScreenerView, string[]][]) {
      cleanup();
      renderTable([makeRow('AAPL')], { view });
      expect(screen.getAllByRole('link', { name: (n) => names.includes(n) })).toHaveLength(
        names.length,
      );
    }
  });
});

describe('muchas filas', () => {
  it('500 filas se pintan enteras, con todas sus celdas', () => {
    const rows = Array.from({ length: 500 }, (_, index) =>
      makeRow(`S${index}`, { name: `Valor ${index}`, mine: index % 50 === 0 }),
    );

    renderTable(rows);

    expect(document.querySelectorAll('tbody tr')).toHaveLength(500);
    expect(screen.getByRole('link', { name: 'S499' })).toBeTruthy();
    expect(within(row('S250')).getAllByRole('cell')).toHaveLength(6);
    expect(screen.getAllByText('Uno de tus valores')).toHaveLength(10);
  });
});
