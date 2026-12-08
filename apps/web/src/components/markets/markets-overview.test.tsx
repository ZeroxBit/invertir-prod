// @vitest-environment jsdom
import type { MarketOverview } from '@invertir/shared';
import { cleanup, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket } from '@/lib/realtime/test-utils';
import { SAMPLE_OVERVIEW, makeSection } from './fixtures';
import { MarketsOverview } from './markets-overview';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

beforeEach(() => {
  setRealtimeClient(new RealtimeClient({ createSocket: () => new FakeSocket() }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

const headings = (level: number) =>
  screen.getAllByRole('heading', { level }).map((heading) => heading.textContent);

/** Fila (`<tr>`) de la tabla de una sección que contiene el símbolo. */
function rowOf(table: string, symbol: string): HTMLElement {
  const row = within(screen.getByRole('table', { name: table }))
    .getByRole('link', { name: symbol })
    .closest('tr');
  if (!row) throw new Error(`No hay fila de ${symbol} en ${table}`);
  return row;
}

describe('MarketsOverview', () => {
  it('muestra el título y las secciones en orden: índices, movers y una tabla por sección', () => {
    render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

    expect(headings(1)).toEqual(['Mercados']);
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual([
      'Índices (vía ETF)',
      'Los que más se mueven',
      'Acciones',
      'ETF irlandeses (UCITS)',
      'Divisas',
      'Criptomonedas',
    ]);
  });

  describe('franja de índices', () => {
    it('muestra una tarjeta por índice con su nombre, el ETF, la insignia "vía ETF" y el precio', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const strip = screen.getByRole('region', { name: 'Índices (vía ETF)' });
      const cards = within(strip).getAllByRole('listitem');
      expect(cards).toHaveLength(4);
      expect(within(strip).getAllByText('vía ETF')).toHaveLength(4);

      const sp500 = within(strip).getByRole('link', { name: 'S&P 500' });
      expect(sp500.getAttribute('href')).toBe('/instrumento/SPY');
      const card = sp500.closest('li') as HTMLElement;
      expect(within(card).getByText('SPY')).toBeTruthy();
      expect(within(card).getByText('726.40')).toBeTruthy();
      expect(card.textContent).toContain('Baja: -7.84 (-1.07%)');
    });

    it('es una cuadrícula de 2 columnas en móvil y tableta y de 4 en escritorio', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const list = within(screen.getByRole('region', { name: 'Índices (vía ETF)' })).getByRole(
        'list',
      );
      expect(list.className).toContain('grid-cols-2');
      expect(list.className).toContain('lg:grid-cols-4');
    });

    it('en las tarjetas estrechas la sparkline va en su propia fila, a ancho completo, sin solaparse', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const card = screen.getByRole('link', { name: 'S&P 500' }).closest('li') as HTMLElement;
      // La tarjeta es un contenedor: el diseño depende de SU ancho, no del de la pantalla.
      expect(card.className).toContain('@container');

      const sparkline = card.querySelector('svg[preserveAspectRatio]')?.parentElement;
      const row = sparkline?.parentElement;
      // Estrecha: ancho completo (baja a otra fila); ancha: 4 rem a la derecha del cambio.
      expect(sparkline?.className).toContain('w-full');
      expect(sparkline?.className).toContain('@[13rem]:w-16');
      // Si aun así no cupieran juntos, la fila los parte en vez de superponerlos.
      expect(row?.className).toContain('flex-wrap');
      // El precio grande se recorta antes que desbordar la tarjeta.
      expect(within(card).getByText('726.40').closest('p')?.className).toContain('truncate');
    });

    it('colorea la minigráfica por su tendencia, aparte del color del cambio del día', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const card = screen.getByRole('link', { name: 'S&P 500' }).closest('li') as HTMLElement;
      const colors = [...card.querySelectorAll('svg')].map((svg) => svg.parentElement?.className);
      // La serie [90, 95, 92, 100] sube (verde) aunque hoy el ETF baje (rojo).
      expect(colors.some((color) => color?.includes('text-positive'))).toBe(true);
      expect(colors.some((color) => color?.includes('text-negative'))).toBe(true);
    });
  });

  describe('tablas por sección', () => {
    it('cada fila enlaza a la ficha y muestra nombre, precio, cambio y porcentaje', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const row = rowOf('Acciones', 'AAPL');
      expect(within(row).getByRole('link', { name: 'AAPL' }).getAttribute('href')).toBe(
        '/instrumento/AAPL',
      );
      expect(within(row).getByText('Apple Inc.')).toBeTruthy();
      expect(row.textContent).toContain('192.50');
      expect(row.textContent).toContain('Sube: +2.50');
      expect(row.textContent).toContain('Sube: +1.32%');
      expect(within(row).getByText('51.2 M')).toBeTruthy();
    });

    it('usa encabezados de columna con scope y encabezados de fila', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const table = screen.getByRole('table', { name: 'Acciones' });
      const columns = within(table).getAllByRole('columnheader');
      expect(columns.map((column) => column.textContent)).toEqual([
        'Favorito',
        'Símbolo',
        'Precio',
        'Cambio',
        'Cambio %',
        '30 sesiones',
        'Volumen',
      ]);
      expect(columns.every((column) => column.getAttribute('scope') === 'col')).toBe(true);
      expect(
        within(table)
          .getAllByRole('rowheader')
          .map((cell) => cell.textContent),
      ).toEqual(['AAPLApple Inc.', 'MSFTMicrosoft Corporation']);
    });

    it('en el móvil oculta el sparkline y el volumen (cabecera y celdas)', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const table = screen.getByRole('table', { name: 'Acciones' });
      const hidden = ['30 sesiones', 'Volumen'].map((name) =>
        within(table).getByRole('columnheader', { name }),
      );
      for (const header of hidden) expect(header.className).toContain('hidden md:table-cell');

      const row = rowOf('Acciones', 'AAPL');
      const cells = [...row.querySelectorAll('td')];
      expect(cells.filter((cell) => cell.className.includes('hidden md:table-cell'))).toHaveLength(
        2,
      );
      // Celdas: estrella, precio, cambio, %, sparkline (con su gráfica) y volumen.
      expect(cells[4]?.querySelector('svg')).not.toBeNull();
    });

    it('las divisas y la cripto no llevan columna de volumen', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      for (const name of ['Divisas', 'Criptomonedas']) {
        const table = screen.getByRole('table', { name });
        expect(within(table).queryByRole('columnheader', { name: 'Volumen' })).toBeNull();
        // Ni volumen ni estrella de favoritos: las divisas y la cripto no se pueden marcar.
        expect(within(table).queryByRole('columnheader', { name: 'Favorito' })).toBeNull();
        expect(within(table).getAllByRole('columnheader')).toHaveLength(5);
      }
    });

    it('formatea cada activo con sus decimales y enlaza los pares con guion bajo', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const eur = rowOf('Divisas', 'EUR/USD');
      expect(within(eur).getByRole('link', { name: 'EUR/USD' }).getAttribute('href')).toBe(
        '/instrumento/EUR_USD',
      );
      expect(eur.textContent).toContain('1.08024');
      expect(eur.textContent).toContain('Baja: -0.00062');
      expect(rowOf('Criptomonedas', 'BTC/USD').textContent).toContain('67,123.46');
    });

    it('los ETF irlandeses llevan la insignia "Cierre diario" y su divisa', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const cspx = rowOf('ETF irlandeses (UCITS)', 'CSPX.L');
      expect(within(cspx).getByText('Cierre diario')).toBeTruthy();
      expect(cspx.textContent).toContain('USD\u00a0612.30');

      const eqqq = rowOf('ETF irlandeses (UCITS)', 'EQQQ.L');
      expect(eqqq.textContent).toContain('50,100.00\u00a0GBX');

      expect(screen.getAllByText('Cierre diario')).toHaveLength(2);
    });

    it('omite las secciones sin instrumentos', () => {
      const overview: MarketOverview = {
        ...SAMPLE_OVERVIEW,
        sections: [...SAMPLE_OVERVIEW.sections, makeSection('etfs', [])],
      };
      render(<MarketsOverview overview={overview} />);

      expect(screen.queryByRole('heading', { name: 'ETF de EE.UU.' })).toBeNull();
      expect(screen.queryByRole('table', { name: 'ETF de EE.UU.' })).toBeNull();
      expect(headings(2)).toEqual([
        'Índices (vía ETF)',
        'Los que más se mueven',
        'Acciones',
        'ETF irlandeses (UCITS)',
        'Divisas',
        'Criptomonedas',
      ]);
    });

    it('muestra "—" cuando un instrumento aún no tiene cotización', () => {
      const overview: MarketOverview = {
        ...SAMPLE_OVERVIEW,
        sections: [
          makeSection('stocks', [
            { ...SAMPLE_OVERVIEW.sections[1]!.items[0]!, quote: null, sparkline: [] },
          ]),
        ],
      };
      render(<MarketsOverview overview={overview} />);

      const row = rowOf('Acciones', 'AAPL');
      expect(row.textContent).toContain('—');
      expect(row.textContent).not.toContain('Sube');
    });
  });

  describe('movers', () => {
    it('muestra tres tablas: más suben, más bajan y más negociadas (esta con volumen)', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const panels = screen.getByRole('region', { name: 'Los que más se mueven' });
      expect(
        within(panels)
          .getAllByRole('heading', { level: 3 })
          .map((h) => h.textContent),
      ).toEqual(['Más suben', 'Más bajan', 'Más negociadas']);

      const gainers = within(screen.getByRole('table', { name: 'Más suben' }));
      expect(gainers.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual([
        'AAPLApple Inc.',
      ]);
      expect(gainers.queryByRole('columnheader', { name: 'Volumen' })).toBeNull();

      const losers = within(screen.getByRole('table', { name: 'Más bajan' }));
      // El ETF de un índice se identifica con el nombre del índice.
      expect(losers.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual([
        'MSFTMicrosoft Corporation',
        'SPYS&P 500',
      ]);

      const active = within(screen.getByRole('table', { name: 'Más negociadas' }));
      expect(active.getByRole('columnheader', { name: 'Volumen' })).toBeTruthy();
      expect(active.getByText('51.2 M')).toBeTruthy();
    });

    // jsdom no calcula estilos: se comprueban las clases que fijan el reparto (medido con el CSS real
    // entre 320 y 1920 px; ver el comentario de `Movers`).
    it('reparte los paneles en 1 columna, 2 desde 768 px y 3 desde 1152 px', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const grid = screen
        .getByRole('region', { name: 'Los que más se mueven' })
        .querySelector('.grid');
      expect(grid?.className).toContain('grid-cols-1');
      expect(grid?.className).toContain('md:grid-cols-2');
      expect(grid?.className).toContain('min-[72rem]:grid-cols-3');
      // Con dos columnas, "Más negociadas" (la tabla más ancha) ocupa toda la fila.
      const active = screen.getByRole('heading', { name: 'Más negociadas' }).closest('section');
      expect(active?.className).toContain('md:col-span-2');
      expect(active?.className).toContain('min-[72rem]:col-span-1');
      for (const name of ['Más suben', 'Más bajan']) {
        expect(screen.getByRole('heading', { name }).closest('section')?.className).not.toContain(
          'col-span',
        );
      }
    });

    it('las tablas no se desplazan: el símbolo recorta el nombre y las celdas son compactas', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      for (const name of ['Más suben', 'Más bajan', 'Más negociadas']) {
        const table = screen.getByRole('table', { name });
        expect(table.className).toContain('[&_td]:px-2');
        expect(table.className).toContain('[&_th]:px-2');
        for (const cell of within(table).getAllByRole('rowheader')) {
          // La celda del símbolo absorbe el ancho que sobra; el nombre se corta con puntos suspensivos.
          expect(cell.className).toContain('w-full');
          expect(cell.className).toContain('max-w-0');
          expect(cell.querySelector('.truncate')).not.toBeNull();
        }
      }
    });

    it('la columna de volumen se oculta bajo 640 px y el volumen pasa bajo el nombre', () => {
      render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      const active = within(screen.getByRole('table', { name: 'Más negociadas' }));
      expect(active.getByRole('columnheader', { name: 'Volumen' }).className).toContain(
        'hidden sm:table-cell',
      );
      const volumeCell = active.getAllByText('51.2 M')[0]?.closest('td');
      expect(volumeCell?.className).toContain('hidden sm:table-cell');
      // La línea "Vol." solo se ve en pantallas estrechas y solo en esta tabla.
      const narrow = active.getAllByText('Vol. 51.2 M');
      expect(narrow).toHaveLength(1);
      expect(narrow[0]?.className).toContain('sm:hidden');
      const gainers = within(screen.getByRole('table', { name: 'Más suben' }));
      expect(gainers.queryByText(/^Vol\./)).toBeNull();
    });

    it('cada lista vacía muestra "Sin datos ahora"', () => {
      const overview: MarketOverview = {
        ...SAMPLE_OVERVIEW,
        movers: { gainers: [], losers: [], mostActive: [] },
      };
      render(<MarketsOverview overview={overview} />);

      expect(screen.getAllByText('Sin datos ahora')).toHaveLength(3);
      expect(screen.queryByRole('table', { name: 'Más suben' })).toBeNull();
      expect(screen.getByRole('heading', { name: 'Más suben' })).toBeTruthy();
    });

    it('solo vacía la lista que no tiene datos', () => {
      const overview: MarketOverview = {
        ...SAMPLE_OVERVIEW,
        movers: { ...SAMPLE_OVERVIEW.movers, gainers: [] },
      };
      render(<MarketsOverview overview={overview} />);

      expect(screen.getAllByText('Sin datos ahora')).toHaveLength(1);
      expect(screen.getByRole('table', { name: 'Más bajan' })).toBeTruthy();
    });
  });

  describe('pie de la portada', () => {
    it('muestra la hora de la lista con LocalTime y la nota sobre el origen de los datos', () => {
      const { container } = render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

      expect(container.querySelector('time')?.getAttribute('datetime')).toBe(
        SAMPLE_OVERVIEW.generatedAt,
      );
      expect(
        screen.getByText(
          'Datos de Twelve Data (EE.UU., divisas y cripto) y Alpha Vantage (ETF irlandeses, cierre del día anterior). Noticias: Finnhub y el medio de cada titular.',
        ),
      ).toBeTruthy();
    });

    it('con una portada sin secciones explica que aún no hay cotizaciones', () => {
      render(
        <MarketsOverview
          overview={{
            ...SAMPLE_OVERVIEW,
            sections: [],
            movers: { gainers: [], losers: [], mostActive: [] },
          }}
        />,
      );

      expect(screen.getByText('Todavía no hay cotizaciones para mostrar')).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.getByRole('heading', { level: 1, name: 'Mercados' })).toBeTruthy();
    });
  });

  it('se puede renderizar en el servidor con los datos iniciales y "Conectando…"', () => {
    const html = renderToString(<MarketsOverview overview={SAMPLE_OVERVIEW} />);

    expect(html).toContain('AAPL');
    expect(html).toContain('192.50');
    expect(html).toContain('Conectando…');
    expect(html).toContain('726.40');
  });
});
