// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PositionsSection, sortPositions } from './positions';
import { AAPL, BTC, CSPX, SAP, makeMissingPricePosition, makePosition } from './test-fixtures';

afterEach(cleanup);

const NBSP = ' ';
const pair = (base: number | null) => ({ local: base, base });

const apple = makePosition({ instrument: AAPL, value: pair(1800), weight: 0.6 });
const etf = makePosition({
  instrument: CSPX,
  quantity: '3.5',
  averageCost: 61000,
  price: 62000,
  value: pair(840),
  unrealizedGain: pair(40),
  dayGain: pair(-5),
  weight: 0.4,
});
const crypto = makePosition({
  instrument: BTC,
  quantity: '0.5',
  averageCost: 30000,
  price: 40000,
  value: pair(20000),
  unrealizedGain: pair(5000),
  dayGain: pair(100),
  weight: 0.1,
});
const noPrice = makeMissingPricePosition(SAP);

const symbols = (positions: readonly { instrument: { symbol: string } }[]) =>
  positions.map((position) => position.instrument.symbol);

describe('sortPositions', () => {
  const all = [apple, etf, crypto, noPrice];

  it('por valor de mayor a menor, con lo que no tiene dato siempre al final', () => {
    expect(symbols(sortPositions(all, 'value', 'desc'))).toEqual([
      'BTC/USD',
      'AAPL',
      'CSPX.L',
      'SAP',
    ]);
    expect(symbols(sortPositions(all, 'value', 'asc'))).toEqual([
      'CSPX.L',
      'AAPL',
      'BTC/USD',
      'SAP',
    ]);
  });

  it('por símbolo, de la A a la Z y al revés', () => {
    expect(symbols(sortPositions(all, 'symbol', 'asc'))).toEqual([
      'AAPL',
      'BTC/USD',
      'CSPX.L',
      'SAP',
    ]);
    expect(symbols(sortPositions(all, 'symbol', 'desc'))).toEqual([
      'SAP',
      'CSPX.L',
      'BTC/USD',
      'AAPL',
    ]);
  });

  it('la cantidad se compara como número, no como texto', () => {
    expect(symbols(sortPositions([apple, etf, crypto], 'quantity', 'desc'))).toEqual([
      'AAPL',
      'CSPX.L',
      'BTC/USD',
    ]);
  });

  it('precio, costo promedio, ganancias y peso', () => {
    expect(symbols(sortPositions(all, 'price', 'asc'))).toEqual([
      'AAPL',
      'BTC/USD',
      'CSPX.L',
      'SAP',
    ]);
    expect(symbols(sortPositions(all, 'averageCost', 'desc'))).toEqual([
      'CSPX.L',
      'BTC/USD',
      'AAPL',
      'SAP',
    ]);
    expect(symbols(sortPositions(all, 'dayGain', 'desc'))).toEqual([
      'BTC/USD',
      'AAPL',
      'CSPX.L',
      'SAP',
    ]);
    expect(symbols(sortPositions(all, 'unrealizedGain', 'asc'))).toEqual([
      'CSPX.L',
      'AAPL',
      'BTC/USD',
      'SAP',
    ]);
    expect(symbols(sortPositions(all, 'weight', 'desc'))).toEqual([
      'AAPL',
      'CSPX.L',
      'BTC/USD',
      'SAP',
    ]);
  });

  it('un empate se rompe por símbolo y no modifica la lista original', () => {
    const tie = [
      makePosition({ instrument: CSPX, value: pair(10) }),
      makePosition({ instrument: AAPL, value: pair(10) }),
    ];
    expect(symbols(sortPositions(tie, 'value', 'desc'))).toEqual(['AAPL', 'CSPX.L']);
    expect(symbols(tie)).toEqual(['CSPX.L', 'AAPL']);
  });

  it('dos posiciones sin dato se ordenan por símbolo', () => {
    const other = makeMissingPricePosition(CSPX);
    expect(symbols(sortPositions([noPrice, other], 'value', 'desc'))).toEqual(['CSPX.L', 'SAP']);
  });
});

describe('PositionsSection: tabla', () => {
  const table = () => screen.getByRole('table', { name: 'Posiciones abiertas' });
  const bodyRows = () => within(table()).getAllByRole('row').slice(1);
  const order = () => bodyRows().map((row) => row.getAttribute('data-symbol'));

  it('muestra cada cifra: precio y costo en la divisa del instrumento, el resto en la base', () => {
    render(<PositionsSection positions={[apple, etf]} currency="USD" />);

    const aapl = bodyRows().find((row) => row.getAttribute('data-symbol') === 'AAPL')!;
    const text = aapl.textContent ?? '';
    expect(text).toContain('Apple Inc.');
    expect(within(aapl).getByRole('link', { name: 'AAPL' }).getAttribute('href')).toBe(
      '/instrumento/AAPL',
    );
    expect(text).toContain(`USD${NBSP}150.00`); // costo promedio
    expect(text).toContain(`USD${NBSP}180.00`); // precio
    expect(text).toContain(`USD${NBSP}1,800.00`); // valor
    expect(text).toContain(`+USD${NBSP}25.00 (+1.41%)`); // día
    expect(text).toContain(`+USD${NBSP}300.00 (+20.00%)`); // no realizada
    expect(text).toContain('60.0%'); // peso

    const cspx = bodyRows().find((row) => row.getAttribute('data-symbol') === 'CSPX.L')!;
    expect(cspx.textContent).toContain(`61,000.00${NBSP}GBX`); // en peniques
    expect(cspx.textContent).toContain('3.5'); // cantidad
    expect(cspx.textContent).toContain(`-USD${NBSP}5.00`); // pérdida del día con signo
  });

  it('empieza por valor de mayor a menor y cambia al pulsar una columna', () => {
    render(<PositionsSection positions={[etf, apple, crypto]} currency="USD" />);
    expect(order()).toEqual(['BTC/USD', 'AAPL', 'CSPX.L']);
    const valueHeader = within(table()).getByRole('columnheader', { name: /^Valor/ });
    expect(valueHeader.getAttribute('aria-sort')).toBe('descending');

    fireEvent.click(within(valueHeader).getByRole('button'));
    expect(order()).toEqual(['CSPX.L', 'AAPL', 'BTC/USD']);
    expect(valueHeader.getAttribute('aria-sort')).toBe('ascending');

    const nameHeader = within(table()).getByRole('columnheader', { name: /^Instrumento/ });
    fireEvent.click(within(nameHeader).getByRole('button'));
    expect(order()).toEqual(['AAPL', 'BTC/USD', 'CSPX.L']);
    expect(nameHeader.getAttribute('aria-sort')).toBe('ascending');
    expect(valueHeader.getAttribute('aria-sort')).toBeNull();
  });

  it('las ocho cabeceras son botones del SortableTh genérico (no enlaces) y la flecha sigue a la columna activa', () => {
    render(<PositionsSection positions={[etf, apple, crypto]} currency="USD" />);

    const headers = within(table()).getAllByRole('columnheader');
    expect(headers).toHaveLength(8);
    for (const header of headers) {
      expect(within(header).getAllByRole('button')).toHaveLength(1);
      expect(within(header).queryByRole('link')).toBeNull();
    }
    const value = within(table()).getByRole('columnheader', { name: /^Valor/ });
    expect(value.textContent).toBe('Valor▼');

    // Primero la dirección contraria en la misma columna y luego otra columna: de cifras, de mayor a menor.
    fireEvent.click(within(value).getByRole('button'));
    expect(value.textContent).toBe('Valor▲');
    const weight = within(table()).getByRole('columnheader', { name: /^Peso/ });
    fireEvent.click(within(weight).getByRole('button'));
    expect(weight.getAttribute('aria-sort')).toBe('descending');
    expect(weight.textContent).toBe('Peso▼');
    expect(value.textContent).toBe('Valor');
  });

  it('lo que falta es "Sin dato" con su motivo, nunca un cero, y va al final', () => {
    render(<PositionsSection positions={[noPrice, apple]} currency="USD" />);
    expect(order()).toEqual(['AAPL', 'SAP']);

    const row = bodyRows().find((item) => item.getAttribute('data-symbol') === 'SAP')!;
    const cells = within(row).getAllByRole('cell');
    // precio, valor, día, no realizada, peso
    for (const index of [3, 4, 5, 6, 7]) {
      expect(cells[index]?.textContent).toContain('Sin dato');
    }
    // Ni precio, ni valor, ni ganancias, ni peso: ninguna cifra (un cero sería inventar un dato).
    for (const index of [3, 4, 5, 6, 7]) {
      expect(cells[index]?.textContent).not.toMatch(/\d/);
    }
    // El motivo, en lenguaje llano, está disponible junto al valor.
    const tip = within(cells[4]!).getByRole('button', { name: 'Qué es: Sin dato' });
    const reason = document.getElementById(tip.getAttribute('aria-describedby')!);
    expect(reason?.textContent).toContain('Sin cotización de SAP');
  });
});

describe('PositionsSection: tarjetas del móvil', () => {
  const list = () => screen.getByRole('list', { name: 'Posiciones' });
  const cards = () => within(list()).getAllByRole('listitem');

  it('hay una tarjeta por posición con lo importante', () => {
    render(<PositionsSection positions={[apple, etf]} currency="USD" />);
    expect(cards().map((card) => card.getAttribute('data-symbol'))).toEqual(['AAPL', 'CSPX.L']);
    const text = cards()[0]!.textContent ?? '';
    expect(text).toContain(`USD${NBSP}1,800.00`);
    expect(text).toContain('60.0% del total');
    expect(text).toContain('Ganancia del día');
    expect(text).toContain('No realizada');
    expect(text).toContain('Cotización');
  });

  it('la hora de la cotización de un ETF con solo velas diarias es la fecha de su sesión', () => {
    const daily = makePosition({
      instrument: CSPX,
      priceAt: '2026-12-04T00:00:00.000Z',
    });
    render(<PositionsSection positions={[daily, apple]} currency="USD" />);

    const timeOf = (symbol: string) =>
      cards()
        .find((card) => card.getAttribute('data-symbol') === symbol)
        ?.querySelector('time')?.textContent;
    expect(timeOf('CSPX.L')).toBe('4 dic 2026');
    // Una acción con cotización en horario de mercado conserva la hora local.
    expect(timeOf('AAPL')).toMatch(/:\d\d/);
  });

  it('las ganancias de la tarjeta caben con 7 cifras: una columna en el móvil y el porcentaje baja de línea', () => {
    const big = makePosition({
      instrument: AAPL,
      dayGain: pair(1_234_567.89),
      dayGainPercent: 0.2672,
      unrealizedGain: pair(-9_876_543.21),
      unrealizedGainPercent: -0.1234,
    });
    render(<PositionsSection positions={[big]} currency="MXN" />);

    const card = cards()[0]!;
    const [gains, details] = card.querySelectorAll('dl');
    // Las dos ganancias, solas y en una columna hasta que la TARJETA mide 416 px (no la pantalla:
    // con dos tarjetas por fila, 640 px de pantalla dan tarjetas de solo 290 px).
    expect(gains?.className).toContain('grid-cols-1');
    expect(gains?.className).toContain('@min-[26rem]:grid-cols-2');
    expect(card.className).toContain('@container');
    expect(gains?.textContent).toContain(`+MXN${NBSP}1,234,567.89 (+26.72%)`);
    expect(gains?.textContent).toContain(`-MXN${NBSP}9,876,543.21 (-12.34%)`);
    for (const gain of gains!.querySelectorAll('[data-trend]')) {
      expect(gain.className).not.toContain('whitespace-nowrap');
      expect(gain.querySelector('.flex-wrap')).not.toBeNull();
      expect(gain.querySelectorAll('.whitespace-nowrap')).toHaveLength(2);
    }
    // Lo demás sigue en dos columnas y puede encoger (min-w-0) en vez de salirse de la tarjeta.
    expect(details?.className).toContain('grid-cols-2');
    for (const item of details!.children) expect(item.className).toContain('min-w-0');
  });

  it('se ordena con el selector y con el botón de dirección', () => {
    render(<PositionsSection positions={[etf, apple, crypto]} currency="USD" />);
    const select = screen.getByLabelText('Ordenar por') as HTMLSelectElement;
    expect(select.value).toBe('value');

    fireEvent.change(select, { target: { value: 'symbol' } });
    expect(cards().map((card) => card.getAttribute('data-symbol'))).toEqual([
      'AAPL',
      'BTC/USD',
      'CSPX.L',
    ]);

    fireEvent.click(screen.getByRole('button', { name: /Orden ascendente/ }));
    expect(cards().map((card) => card.getAttribute('data-symbol'))).toEqual([
      'CSPX.L',
      'BTC/USD',
      'AAPL',
    ]);
  });

  it('sin dato: dice "Sin dato" y explica por qué', () => {
    render(<PositionsSection positions={[noPrice]} currency="USD" />);
    const card = cards()[0]!;
    expect(card.textContent).toContain('Sin dato');
    expect(
      within(card).getAllByRole('button', { name: 'Qué es: Sin dato' }).length,
    ).toBeGreaterThan(0);
    expect(card.textContent).toContain('Peso: Sin dato');
    expect(card.textContent).not.toContain('del total');
  });
});

describe('PositionsSection: tarjetas o tabla según el ancho', () => {
  // jsdom no calcula el CSS: se comprueba que las tres piezas cambian en el MISMO punto (1200 px,
  // medido con los importes más anchos) y que las tarjetas se reparten en 1 o 2 columnas por fila.
  const BREAKPOINT = 'min-[1200px]';

  it('el selector "Ordenar por" y las tarjetas se ven hasta 1200 px y la tabla, desde ahí', () => {
    render(<PositionsSection positions={[apple, etf]} currency="USD" />);

    const sortControl = screen.getByLabelText('Ordenar por').parentElement!;
    expect(sortControl.className).toContain(`${BREAKPOINT}:hidden`);
    expect(sortControl.className).not.toContain('md:hidden');

    const list = screen.getByRole('list', { name: 'Posiciones' });
    expect(list.className).toContain(`${BREAKPOINT}:hidden`);
    expect(list.className).not.toContain('md:hidden');

    const tableCard = screen
      .getByRole('table', { name: 'Posiciones abiertas' })
      .closest('.hidden')!;
    expect(tableCard.className).toContain(`${BREAKPOINT}:block`);
    expect(tableCard.className).not.toContain('md:block');
  });

  it('las tarjetas van en una columna y en dos desde 640 px, en una cuadrícula (mismo orden de lectura)', () => {
    render(<PositionsSection positions={[apple, etf, crypto]} currency="USD" />);
    const list = screen.getByRole('list', { name: 'Posiciones' });
    // Una cuadrícula se lee por filas (izquierda a derecha, luego abajo), como la ordenación; las
    // columnas de CSS (`columns-2`) la leerían por columnas.
    expect(list.className).toContain('grid');
    expect(list.className).toContain('grid-cols-1');
    expect(list.className).toContain('sm:grid-cols-2');
    expect(list.className).not.toContain('columns-');
    for (const card of list.children) expect(card.className).toContain('min-w-0');
    expect([...list.children].map((card) => card.getAttribute('data-symbol'))).toEqual([
      'BTC/USD',
      'AAPL',
      'CSPX.L',
    ]);
  });

  it('en la tabla las ganancias llevan el porcentaje debajo del importe (ocupan menos ancho)', () => {
    render(<PositionsSection positions={[apple]} currency="MXN" />);
    const row = within(screen.getByRole('table', { name: 'Posiciones abiertas' })).getAllByRole(
      'row',
    )[1]!;
    const gains = row.querySelectorAll('[data-trend]');
    expect(gains).toHaveLength(2);
    for (const gain of gains) {
      expect(gain.querySelector('.flex-col')).not.toBeNull();
      // El texto sigue siendo "importe (porcentaje)", también para lectores de pantalla.
      expect(gain.textContent).toMatch(/\(\+\d+\.\d{2}%\)/);
    }
  });

  it('la tabla reduce el relleno de sus celdas y el nombre largo del instrumento lleva su título', () => {
    const long = makePosition({
      instrument: {
        ...AAPL,
        name: 'iShares Core S&P 500 UCITS ETF USD (Acc) con un nombre larguísimo',
      },
    });
    render(<PositionsSection positions={[long]} currency="USD" />);
    const table = screen.getByRole('table', { name: 'Posiciones abiertas' });
    expect(table.className).toContain('[&_td]:px-2.5');
    expect(table.className).toContain('[&_th]:px-2.5');
    const name = within(table).getByTitle(/nombre larguísimo/);
    expect(name.className).toContain('truncate');
  });
});

describe('PositionsSection: vacío', () => {
  it('sin posiciones lo dice', () => {
    render(<PositionsSection positions={[]} currency="USD" />);
    expect(screen.getByTestId('no-positions').textContent).toBe('No tienes posiciones abiertas.');
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('PositionsSection: divisa base', () => {
  it('lo que va en la base se escribe en MXN y la nota lo aclara', () => {
    render(
      <PositionsSection
        positions={[makePosition({ value: { local: 1800, base: 36000 } })]}
        currency="MXN"
      />,
    );
    const row = within(screen.getByRole('table')).getAllByRole('row')[1]!;
    expect(row.textContent).toContain(`MXN${NBSP}36,000.00`);
    expect(screen.getByText(/el resto, en MXN/)).toBeTruthy();
  });
});
