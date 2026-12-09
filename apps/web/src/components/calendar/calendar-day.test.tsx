// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { groupByDay } from '@/lib/calendar/group';
import { makeEarning } from '@/lib/calendar/test-fixtures';
import { CalendarDay } from './calendar-day';

afterEach(cleanup);

function renderDay(
  items: Parameters<typeof groupByDay>[0],
  { today = null, weekYear = 2026 }: { today?: string | null; weekYear?: number } = {},
) {
  const [day] = groupByDay(items);
  if (!day) throw new Error('Sin día');
  return render(<CalendarDay day={day} today={today} weekYear={weekYear} />);
}

const table = () => screen.getByRole('table');
const cards = () => screen.getAllByRole('listitem');

/** `n` empresas el mismo día, de mayor a menor en ingresos: S0 es la más grande. */
const many = (n: number, overrides: Parameters<typeof makeEarning>[1] = {}) =>
  Array.from({ length: n }, (_, i) =>
    makeEarning(`S${i}`, { revenueEstimate: 1e9 - i * 1e6, ...overrides }),
  );

describe('CalendarDay: encabezado', () => {
  it('lleva el día, el número de empresas y su región', () => {
    renderDay([makeEarning('AAPL'), makeEarning('MSFT')]);

    const region = screen.getByRole('region', { name: 'miércoles 9 de diciembre' });
    expect(within(region).getByRole('heading', { level: 3 }).textContent).toBe(
      'miércoles 9 de diciembre',
    );
    expect(within(region).getByText('2 empresas')).toBeTruthy();
  });

  it('una sola empresa, en singular', () => {
    renderDay([makeEarning('AAPL')]);

    expect(screen.getByText('1 empresa')).toBeTruthy();
  });

  it.each([
    ['2026-12-09', 'Hoy · miércoles 9 de diciembre'],
    ['2026-12-08', 'Mañana · miércoles 9 de diciembre'],
    ['2026-12-10', 'Ayer · miércoles 9 de diciembre'],
    ['2026-12-12', 'miércoles 9 de diciembre'],
  ])('si hoy es %s, el encabezado dice «%s»', (today, text) => {
    renderDay([makeEarning('AAPL')], { today });

    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(text);
  });

  it('lleva el año si el día es de otro año que su semana', () => {
    renderDay([makeEarning('AAPL', { date: '2027-01-01' })], { weekYear: 2026 });

    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(
      'viernes 1 de enero de 2027',
    );
  });
});

describe('CalendarDay: tabla (escritorio)', () => {
  it('tiene las columnas de empresa, periodo, BPA e ingresos', () => {
    renderDay([makeEarning('AAPL')]);

    expect(
      within(table())
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual([
      'Empresa',
      'Periodo fiscal',
      'BPA est.',
      'BPA real',
      'Ingresos est.',
      'Ingresos reales',
    ]);
    expect(table().parentElement?.className).toContain('hidden md:block');
  });

  it('agrupa las empresas por momento de la sesión, con su título y su número', () => {
    renderDay([
      makeEarning('NOHOUR', { hour: null }),
      makeEarning('AMC1', { hour: 'amc' }),
      makeEarning('AMC2', { hour: 'amc' }),
      makeEarning('BMO', { hour: 'bmo' }),
      makeEarning('DMH', { hour: 'dmh' }),
    ]);

    const groups = within(table())
      .getAllByRole('rowgroup')
      .slice(1) // el primero es el encabezado de columnas
      .map((group) => [
        within(group).getAllByRole('row')[0]?.textContent,
        within(group)
          .getAllByRole('row')
          .slice(1)
          .map((row) => within(row).getAllByRole('link')[0]?.textContent),
      ]);
    expect(groups).toEqual([
      ['Antes de la apertura · 1', ['BMO']],
      ['Durante la sesión · 1', ['DMH']],
      ['Tras el cierre · 2', ['AMC1', 'AMC2']],
      ['Sin hora confirmada · 1', ['NOHOUR']],
    ]);
  });

  it('una fila: empresa con enlace a su ficha, periodo fiscal, estimados y raya en los reales', () => {
    renderDay([
      makeEarning('AAPL', {
        instrument: { name: 'Apple Inc.', type: 'stock' },
        fiscalQuarter: 1,
        fiscalYear: 2027,
        epsEstimate: 2.1,
        revenueEstimate: 120_000_000_000,
      }),
    ]);

    const row = within(table()).getAllByRole('row')[2]!;
    const cells = within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(cells).toEqual(['AAPLApple Inc.', 'T1 2027', '2.10', '—', '120 mil M', '—']);
    expect(within(row).getByRole('link', { name: 'AAPL' }).getAttribute('href')).toBe(
      '/instrumento/AAPL',
    );
  });

  it('una empresa que no está en el catálogo no es un enlace y no lleva nombre', () => {
    renderDay([makeEarning('ZZZZ', { instrument: null })]);

    expect(within(table()).queryByRole('link')).toBeNull();
    expect(within(table()).getByText('ZZZZ')).toBeTruthy();
  });

  it('el símbolo con barra enlaza con su slug', () => {
    renderDay([makeEarning('BRK.B')]);

    expect(within(table()).getByRole('link', { name: 'BRK.B' }).getAttribute('href')).toBe(
      '/instrumento/BRK.B',
    );
  });

  it('mis valores llevan una estrella con su texto accesible; el resto no', () => {
    renderDay([makeEarning('MINE', { mine: true }), makeEarning('OTHER')]);

    const [mine, other] = within(table()).getAllByRole('row').slice(2);
    expect(within(mine!).getByText('Uno de tus valores')).toBeTruthy();
    expect(within(other!).queryByText('Uno de tus valores')).toBeNull();
  });
});

describe('CalendarDay: ADR y moneda', () => {
  const ADR_TEXT = 'Empresa extranjera: sus cifras pueden estar en su moneda local';
  const adrItems = () => [
    makeEarning('BABA', {
      instrument: { name: 'Alibaba Group Holding Ltd. ADR', type: 'stock' },
      epsEstimate: 11.5,
      epsActual: 12.4,
      revenueEstimate: 275_000_000_000,
      revenueActual: 280_000_000_000,
    }),
    makeEarning('NIO', {
      instrument: {
        name: 'NIO Inc. American Depositary Shares, each representing one Class A ordinary share',
        type: 'stock',
      },
    }),
    makeEarning('AAPL', { instrument: { name: 'Apple Inc.', type: 'stock' } }),
    makeEarning('ADRX', { instrument: { name: 'Adrenalina Inc.', type: 'stock' } }),
    makeEarning('NONAME', { instrument: null }),
  ];

  it('marca con «ADR», con título y texto accesible, solo las empresas que son un ADR (tabla y tarjetas)', () => {
    renderDay(adrItems());

    const tags = (root: HTMLElement) =>
      [...root.querySelectorAll<HTMLElement>(`[title="${ADR_TEXT}"]`)].map(
        (tag) => tag.closest('tr, li')?.querySelector('a, span.font-semibold')?.textContent,
      );
    // Mismo orden que la API (a igualdad de ingresos, por símbolo): ADRX, AAPL, BABA, NIO, NONAME...
    expect(tags(table())).toEqual(['BABA', 'NIO']);
    expect(tags(screen.getAllByRole('list')[0]!.parentElement!)).toEqual(['BABA', 'NIO']);
    const tag = within(table()).getAllByText('ADR', { selector: '[aria-hidden="true"]' });
    expect(tag).toHaveLength(2);
    expect(within(table()).getAllByText(ADR_TEXT)).toHaveLength(2); // texto solo para lectores de pantalla
    expect(within(table()).getAllByText(ADR_TEXT)[0]?.className).toContain('sr-only');
  });

  it('el resto de empresas no lleva la etiqueta, ni la que no tiene nombre', () => {
    renderDay([adrItems()[2]!, adrItems()[3]!, adrItems()[4]!]);

    expect(screen.queryByText(ADR_TEXT)).toBeNull();
    expect(screen.queryByText('ADR')).toBeNull();
  });

  it('las cifras van sin moneda: ni «USD» ni «$» ni «¥» junto a los importes o al BPA', () => {
    renderDay(adrItems());

    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/USD|CNY|RMB|\$|¥|US\$/);
    const baba = within(table()).getByRole('link', { name: 'BABA' }).closest('tr')!;
    expect(
      within(baba)
        .getAllByRole('cell')
        .slice(2)
        .map((cell) => cell.textContent),
    ).toEqual(['11.50', '12.40+7.8%', '275\u00a0mil\u00a0M', '280\u00a0mil\u00a0M+1.8%']);
  });

  it('la sorpresa en porcentaje es la de siempre, con la moneda que sea', () => {
    renderDay([adrItems()[0]!]);

    const row = within(table()).getAllByRole('row')[2]!;
    expect(within(row).getAllByRole('cell')[3]?.querySelectorAll('.text-positive')).toHaveLength(2);
  });
});

describe('CalendarDay: sorpresa de los resultados', () => {
  const reported = (overrides: Parameters<typeof makeEarning>[1]) =>
    renderDay([makeEarning('AAPL', overrides)]);
  const cell = (index: number) =>
    within(within(table()).getAllByRole('row')[2]!).getAllByRole('cell')[index]!;

  it('mejor que lo esperado: el real y la sorpresa en verde', () => {
    reported({
      epsEstimate: 1.2,
      epsActual: 1.3,
      revenueEstimate: 94.5e9,
      revenueActual: 96.1e9,
    });

    expect(cell(3).textContent).toBe('1.30+8.3%');
    expect(cell(3).querySelectorAll('.text-positive')).toHaveLength(2);
    expect(cell(5).textContent).toBe('96.1 mil M+1.7%');
    expect(cell(5).querySelectorAll('.text-positive')).toHaveLength(2);
  });

  it('peor que lo esperado: en rojo', () => {
    reported({ epsEstimate: 1.2, epsActual: 1.0, revenueEstimate: 10e9, revenueActual: 9e9 });

    expect(cell(3).textContent).toBe('1.00-16.7%');
    expect(cell(3).querySelectorAll('.text-negative')).toHaveLength(2);
    expect(cell(5).querySelectorAll('.text-negative')).toHaveLength(2);
  });

  it('con un estimado negativo, perder menos de lo esperado sale en verde', () => {
    reported({ epsEstimate: -1, epsActual: -0.5 });

    expect(cell(2).textContent).toBe('-1.00');
    expect(cell(3).textContent).toBe('-0.50+50.0%');
    expect(cell(3).querySelectorAll('.text-positive')).toHaveLength(2);
    expect(cell(3).querySelector('.text-negative')).toBeNull();
  });

  it('con un estimado negativo, perder más de lo esperado sale en rojo', () => {
    reported({ epsEstimate: -0.5, epsActual: -1 });

    expect(cell(3).textContent).toBe('-1.00-100%');
    expect(cell(3).querySelectorAll('.text-negative')).toHaveLength(2);
  });

  it('con el real pero sin estimado, solo el real, sin color ni sorpresa', () => {
    reported({ epsEstimate: null, epsActual: 0.4 });

    expect(cell(3).textContent).toBe('0.40');
    expect(cell(3).querySelector('.text-positive, .text-negative')).toBeNull();
  });

  it('con un estimado de 0 no hay sorpresa (no se puede dividir)', () => {
    reported({ epsEstimate: 0, epsActual: 0.1 });

    expect(cell(3).textContent).toBe('0.10');
  });

  it('antes de presentar, "—" en los reales', () => {
    reported({ epsActual: null, revenueActual: null });

    expect(cell(3).textContent).toBe('—');
    expect(cell(5).textContent).toBe('—');
  });
});

describe('CalendarDay: tarjetas (móvil)', () => {
  it('hay una tarjeta por empresa, visible solo hasta md', () => {
    renderDay([makeEarning('AAPL'), makeEarning('MSFT')]);

    expect(cards()).toHaveLength(2);
    expect(cards()[0]?.closest('.md\\:hidden')).not.toBeNull();
  });

  it('cada tarjeta lleva empresa, periodo fiscal, estimados y reales', () => {
    renderDay([
      makeEarning('AAPL', {
        instrument: { name: 'Apple Inc.', type: 'stock' },
        fiscalQuarter: 1,
        fiscalYear: 2027,
        epsEstimate: 2.1,
        epsActual: 2.3,
        revenueEstimate: 120e9,
        revenueActual: null,
        mine: true,
      }),
    ]);

    const card = within(cards()[0]!);
    expect(card.getByRole('link', { name: 'AAPL' }).getAttribute('href')).toBe('/instrumento/AAPL');
    expect(card.getByText('Apple Inc.')).toBeTruthy();
    expect(card.getByText('T1 2027')).toBeTruthy();
    expect(card.getByText('Uno de tus valores')).toBeTruthy();
    const metrics = card.getAllByRole('term').map((term) => term.textContent);
    expect(metrics).toEqual(['BPA', 'Ingresos']);
    expect(cards()[0]?.textContent).toContain('2.10');
    expect(cards()[0]?.textContent).toContain('2.30+9.5%');
    expect(cards()[0]?.textContent).toContain('120 mil M');
  });

  it('la sorpresa de la tarjeta también va en verde o en rojo', () => {
    renderDay([
      makeEarning('UP', { epsEstimate: 1, epsActual: 1.1 }),
      makeEarning('DOWN', { epsEstimate: 1, epsActual: 0.9 }),
    ]);

    // A igualdad de ingresos, por símbolo: DOWN antes que UP.
    const [down, up] = cards();
    expect(up?.querySelector('.text-positive')?.textContent).toBe('1.10');
    expect(down?.querySelector('.text-negative')?.textContent).toBe('0.90');
  });

  it('los momentos de la sesión son títulos con su número, y no hay desbordes: nada fuerza un ancho', () => {
    renderDay([makeEarning('A', { hour: 'bmo' }), makeEarning('B', { hour: null })]);

    const titles = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(titles).toEqual(['Antes de la apertura · 1', 'Sin hora confirmada · 1']);
    // La cuadrícula usa columnas `minmax(0, 1fr)`: los textos largos no ensanchan la tarjeta.
    expect(cards()[0]?.querySelector('dl')?.className).toContain('minmax(0,1fr)');
  });
});

describe('CalendarDay: las 20 más grandes y "Ver las N restantes"', () => {
  it('con 20 o menos las enseña todas y no hay botón', () => {
    renderDay(many(20));

    expect(cards()).toHaveLength(20);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('con más, enseña las 20 con más ingresos y ofrece ver las restantes', () => {
    renderDay(many(35));

    expect(cards()).toHaveLength(20);
    expect(within(table()).getAllByRole('row')).toHaveLength(1 + 1 + 20); // cabecera, grupo y empresas
    expect(screen.getByText('35 empresas')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ver las 15 restantes' })).toBeTruthy();
    expect(screen.getAllByText('S0', { selector: 'a' })).toHaveLength(2); // tabla y tarjeta
    expect(screen.queryByText('S20')).toBeNull();
  });

  it('al pulsarlo salen todas y el botón pasa a plegarlas', () => {
    renderDay(many(35));

    fireEvent.click(screen.getByRole('button', { name: 'Ver las 15 restantes' }));

    expect(cards()).toHaveLength(35);
    expect(screen.getAllByText('S34')).toHaveLength(2); // tarjeta y tabla
    const fold = screen.getByRole('button', { name: 'Ver solo las 20 mayores' });
    expect(fold.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(fold);
    expect(cards()).toHaveLength(20);
    expect(screen.getByRole('button', { name: 'Ver las 15 restantes' })).toBeTruthy();
  });

  it('con una sola restante, el botón lo dice en singular', () => {
    renderDay(many(21));

    expect(screen.getByRole('button', { name: 'Ver la empresa restante' })).toBeTruthy();
  });

  it('las 20 son las más grandes de todo el día, aunque estén tras el cierre y haya pequeñas antes de la apertura', () => {
    renderDay([
      ...Array.from({ length: 15 }, (_, i) =>
        makeEarning(`SMALL${i}`, { hour: 'bmo', revenueEstimate: 1_000 + i }),
      ),
      ...Array.from({ length: 15 }, (_, i) =>
        makeEarning(`BIG${i}`, { hour: 'amc', revenueEstimate: 1e9 + i }),
      ),
    ]);

    const titles = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(titles).toEqual(['Antes de la apertura · 5', 'Tras el cierre · 15']);
    expect(screen.getByRole('button', { name: 'Ver las 10 restantes' })).toBeTruthy();
  });
});
