// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BarChart } from './bar-chart';
import { LineChart } from './line-chart';

const format = (value: number) => `${value}`;
const money = (value: number) => `USD ${value.toLocaleString('en-US')}`;

const base = {
  title: 'Ingresos y utilidad',
  categories: ['2023', '2024', '2025'],
  formatValue: format,
  formatDetail: money,
};

afterEach(cleanup);

const rects = (container: HTMLElement) => [
  ...container.querySelectorAll<SVGRectElement>('rect[data-series]'),
];
const attr = (element: Element, name: string) => Number(element.getAttribute(name));
/** Posición Y de la línea del cero (la única marcada con el color apagado). */
const zeroY = (container: HTMLElement) =>
  attr(container.querySelector('line.stroke-muted-foreground') as Element, 'y1');

describe('BarChart', () => {
  it('dibuja una barra por valor y agrupa las series una al lado de otra', () => {
    const { container } = render(
      <BarChart
        {...base}
        series={[
          { key: 'a', label: 'Ingresos', values: [10, 20, 30] },
          { key: 'b', label: 'Utilidad', values: [1, 2, 3] },
        ]}
      />,
    );

    expect(rects(container)).toHaveLength(6);
    const first = rects(container).filter((bar) => bar.dataset.category === '2023');
    expect(first.map((bar) => bar.dataset.series)).toEqual(['a', 'b']);
    // La segunda serie queda a la derecha de la primera, sin solaparse.
    expect(attr(first[1] as Element, 'x')).toBeGreaterThanOrEqual(
      attr(first[0] as Element, 'x') + attr(first[0] as Element, 'width'),
    );
  });

  it('la altura de las barras es proporcional al valor', () => {
    const { container } = render(
      <BarChart {...base} series={[{ key: 'a', label: 'Ingresos', values: [10, 20, 40] }]} />,
    );

    const [low, mid, high] = rects(container).map((bar) => attr(bar, 'height'));
    expect(mid).toBeCloseTo((low as number) * 2, 0);
    expect(high).toBeCloseTo((low as number) * 4, 0);
  });

  it('los valores negativos salen hacia abajo desde el cero y los positivos hacia arriba', () => {
    const { container } = render(
      <BarChart {...base} series={[{ key: 'a', label: 'Utilidad', values: [50, -30, 20] }]} />,
    );

    const zero = zeroY(container);
    const [positive, negative] = rects(container);
    expect(attr(positive as Element, 'y') + attr(positive as Element, 'height')).toBeCloseTo(
      zero,
      1,
    );
    expect(attr(negative as Element, 'y')).toBeCloseTo(zero, 1);
    expect(attr(negative as Element, 'y') + attr(negative as Element, 'height')).toBeGreaterThan(
      zero,
    );
  });

  it('un hueco (null) es un hueco: no se dibuja barra, nunca una barra de cero', () => {
    const { container } = render(
      <BarChart {...base} series={[{ key: 'a', label: 'Utilidad', values: [10, null, 30] }]} />,
    );

    expect(rects(container).map((bar) => bar.dataset.category)).toEqual(['2023', '2025']);
  });

  it('un cero sí es un dato (barra de la altura mínima), distinto de un hueco', () => {
    const { container } = render(
      <BarChart {...base} series={[{ key: 'a', label: 'Utilidad', values: [10, 0, 30] }]} />,
    );

    expect(rects(container)).toHaveLength(3);
  });

  it('sin datos no falla y dibuja un eje utilizable', () => {
    const { container } = render(
      <BarChart {...base} series={[{ key: 'a', label: 'Utilidad', values: [null, null, null] }]} />,
    );

    expect(rects(container)).toHaveLength(0);
    expect(container.querySelectorAll('text').length).toBeGreaterThan(3);
  });

  it('apilado: los segmentos positivos se suman uno sobre otro y los negativos hacia abajo', () => {
    const { container } = render(
      <BarChart
        {...base}
        categories={['2025']}
        stacked
        series={[
          { key: 'a', label: 'Compra', values: [10] },
          { key: 'b', label: 'Mantener', values: [5] },
          { key: 'c', label: 'Venta', values: [-4] },
        ]}
      />,
    );

    const [a, b, c] = rects(container);
    const zero = zeroY(container);
    expect(attr(a as Element, 'y') + attr(a as Element, 'height')).toBeCloseTo(zero, 1);
    // El segundo segmento empieza donde acaba el primero.
    expect(attr(b as Element, 'y') + attr(b as Element, 'height')).toBeCloseTo(
      attr(a as Element, 'y'),
      1,
    );
    expect(attr(c as Element, 'y')).toBeCloseTo(zero, 1);
    // Misma anchura y misma posición X: es una sola barra.
    expect(attr(a as Element, 'x')).toBe(attr(b as Element, 'x'));
  });

  it('apilado: el eje llega a la suma de los positivos, no al mayor valor', () => {
    const { container } = render(
      <BarChart
        {...base}
        categories={['2025']}
        stacked
        series={[
          { key: 'a', label: 'A', values: [60] },
          { key: 'b', label: 'B', values: [60] },
        ]}
      />,
    );

    const labels = [...container.querySelectorAll('text')].map((text) => Number(text.textContent));
    expect(Math.max(...labels.filter((value) => !Number.isNaN(value)))).toBeGreaterThanOrEqual(120);
  });

  it('usa los colores de la paleta (tokens del tema) o el de la serie', () => {
    const { container } = render(
      <BarChart
        {...base}
        series={[
          { key: 'a', label: 'A', values: [1, 2, 3] },
          { key: 'b', label: 'B', values: [1, 2, 3], color: 'var(--negative)' },
        ]}
      />,
    );

    const [a, b] = [rects(container)[0], rects(container)[1]];
    expect(a?.getAttribute('style')).toContain('var(--accent)');
    expect(b?.getAttribute('style')).toContain('var(--negative)');
  });
});

describe('LineChart', () => {
  const lineBase = { ...base, categories: ['T1', 'T2', 'T3', 'T4', 'T5'] };
  const paths = (container: HTMLElement) => [...container.querySelectorAll('g[data-series] path')];
  const dots = (container: HTMLElement) => [...container.querySelectorAll('circle[data-value]')];

  it('una línea continua con un punto por periodo', () => {
    const { container } = render(
      <LineChart {...lineBase} series={[{ key: 'm', label: 'Margen', values: [1, 2, 3, 4, 5] }]} />,
    );

    expect(paths(container)).toHaveLength(1);
    expect(dots(container)).toHaveLength(5);
  });

  it('un hueco (null) corta la línea en dos, sin dibujar el punto ni bajar a cero', () => {
    const { container } = render(
      <LineChart
        {...lineBase}
        series={[{ key: 'm', label: 'Margen', values: [1, 2, null, 4, 5] }]}
      />,
    );

    expect(paths(container)).toHaveLength(2);
    expect(dots(container)).toHaveLength(4);
    expect(dots(container).map((dot) => dot.getAttribute('data-category'))).toEqual([
      'T1',
      'T2',
      'T4',
      'T5',
    ]);
  });

  it('un punto aislado entre huecos se dibuja solo, sin línea', () => {
    const { container } = render(
      <LineChart
        {...lineBase}
        series={[{ key: 'm', label: 'Margen', values: [null, 2, null, 4, 5] }]}
      />,
    );

    expect(paths(container)).toHaveLength(1);
    expect(dots(container)).toHaveLength(3);
  });

  it('los valores negativos quedan por debajo de la línea del cero', () => {
    const { container } = render(
      <LineChart
        {...lineBase}
        series={[{ key: 'm', label: 'Margen', values: [5, -3, 4, 1, 2] }]}
      />,
    );

    const zero = zeroY(container);
    const [high, low] = dots(container);
    expect(attr(high as Element, 'cy')).toBeLessThan(zero);
    expect(attr(low as Element, 'cy')).toBeGreaterThan(zero);
  });

  it('varias series: una línea por serie con su color', () => {
    const { container } = render(
      <LineChart
        {...lineBase}
        series={[
          { key: 'a', label: 'ROE', values: [1, 2, 3, 4, 5] },
          { key: 'b', label: 'ROA', values: [1, 1, 2, 2, 3] },
        ]}
      />,
    );

    expect(paths(container)).toHaveLength(2);
    expect(paths(container)[0]?.getAttribute('style')).toContain('var(--accent)');
    expect(paths(container)[1]?.getAttribute('style')).toContain('var(--positive)');
  });
});

describe.each([
  ['BarChart', BarChart],
  ['LineChart', LineChart],
] as const)('%s: accesibilidad', (_name, Chart) => {
  const series = [
    { key: 'a', label: 'Ingresos', values: [10, null, 30] },
    { key: 'b', label: 'Utilidad', values: [1, 2, 3] },
  ];

  it('el dibujo es decorativo y los datos van en una tabla para lectores de pantalla', () => {
    const { container } = render(<Chart {...base} series={series} />);

    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const table = screen.getByRole('table', { name: 'Ingresos y utilidad' });
    // La tabla va dentro de un contenedor sr-only (una tabla sr-only por sí sola ensancharía la página).
    expect(table.parentElement?.className).toContain('sr-only');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Periodo', 'Ingresos', 'Utilidad']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ['2023', 'USD 10', 'USD 1'],
      ['2024', 'Sin dato', 'USD 2'],
      ['2025', 'USD 30', 'USD 3'],
    ]);
  });

  it('la leyenda escribe el nombre de cada serie (el color no va solo)', () => {
    const { container } = render(<Chart {...base} series={series} />);

    const legend = [...container.querySelectorAll('ul')].find((list) =>
      list.textContent?.includes('Ingresos'),
    );
    expect(legend?.textContent).toBe('IngresosUtilidad');
  });

  it('es un grupo enfocable con nombre y con el título visible', () => {
    render(<Chart {...base} series={series} />);

    const group = screen.getByRole('group');
    expect(group.getAttribute('tabindex')).toBe('0');
    expect(group.getAttribute('aria-label')).toContain('Ingresos y utilidad');
    expect(group.getAttribute('aria-label')).toContain('flechas');
    expect(screen.getByText('Ingresos y utilidad', { selector: 'figcaption span' })).toBeTruthy();
  });

  it('muestra la unidad sobre el gráfico', () => {
    render(<Chart {...base} series={series} unitLabel="Millones de USD" />);

    expect(screen.getByText('Millones de USD')).toBeTruthy();
  });

  it('el contenedor es relative (la tabla sr-only no ensancha la página)', () => {
    const { container } = render(<Chart {...base} series={series} />);

    expect(container.querySelector('figure')?.className).toContain('relative');
  });
});

describe.each([
  ['BarChart', BarChart],
  ['LineChart', LineChart],
] as const)('%s: tooltip', (_name, Chart) => {
  const series = [
    { key: 'a', label: 'Ingresos', values: [10, null, 30] },
    { key: 'b', label: 'Utilidad', values: [1, 2, 3] },
  ];
  const group = () => screen.getByRole('group');
  const tooltip = () => document.querySelector('[aria-hidden="true"].pointer-events-none');
  const live = () => document.querySelector('[aria-live="polite"]')?.textContent;

  it('al enfocar y pulsar → llega al periodo más reciente y muestra sus valores', () => {
    render(<Chart {...base} series={series} />);
    group().focus();

    fireEvent.keyDown(group(), { key: 'ArrowRight' });

    expect(tooltip()?.textContent).toContain('2025');
    expect(tooltip()?.textContent).toContain('USD 30');
    expect(live()).toBe('2025: Ingresos USD 30; Utilidad USD 3');
  });

  it('las flechas recorren los periodos y se detienen en los extremos', () => {
    render(<Chart {...base} series={series} />);

    fireEvent.keyDown(group(), { key: 'ArrowRight' }); // 2025 (el último)
    fireEvent.keyDown(group(), { key: 'ArrowRight' });
    expect(live()).toContain('2025');
    fireEvent.keyDown(group(), { key: 'ArrowLeft' });
    expect(live()).toContain('2024');
    fireEvent.keyDown(group(), { key: 'Home' });
    expect(live()).toContain('2023');
    fireEvent.keyDown(group(), { key: 'ArrowLeft' });
    expect(live()).toContain('2023');
    fireEvent.keyDown(group(), { key: 'End' });
    expect(live()).toContain('2025');
  });

  it('un hueco se lee como "Sin dato" en el tooltip, no como cero', () => {
    render(<Chart {...base} series={series} />);

    fireEvent.keyDown(group(), { key: 'Home' });
    fireEvent.keyDown(group(), { key: 'ArrowRight' });

    expect(tooltip()?.textContent).toContain('2024');
    expect(tooltip()?.textContent).toContain('Sin dato');
    expect(tooltip()?.textContent).not.toContain('USD 0');
    expect(live()).toBe('2024: Ingresos Sin dato; Utilidad USD 2');
  });

  it('Escape y salir del gráfico (blur) ocultan el tooltip', () => {
    render(<Chart {...base} series={series} />);
    fireEvent.keyDown(group(), { key: 'Home' });
    expect(tooltip()).not.toBeNull();

    fireEvent.keyDown(group(), { key: 'Escape' });
    expect(tooltip()).toBeNull();

    fireEvent.keyDown(group(), { key: 'End' });
    fireEvent.blur(group());
    expect(tooltip()).toBeNull();
  });

  it('otras teclas no cambian nada y no se capturan', () => {
    render(<Chart {...base} series={series} />);

    const notPrevented = fireEvent.keyDown(group(), { key: 'a' });

    expect(notPrevented).toBe(true);
    expect(tooltip()).toBeNull();
  });

  it('con el ratón el tooltip sigue al puntero por periodos', () => {
    const { container } = render(<Chart {...base} series={series} />);
    const wrapper = group();
    vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 640,
      bottom: 260,
      width: 640,
      height: 260,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    // El centro de cada periodo sale de los puntos o las barras ya dibujados.
    const marks = [...container.querySelectorAll<SVGElement>('[data-category]')].filter(
      (mark) => mark.dataset.series !== undefined || mark.tagName === 'circle',
    );
    const x = (category: string) => {
      const mark = marks.find((item) => item.dataset.category === category) as SVGElement;
      return mark.tagName === 'circle' ? attr(mark, 'cx') : attr(mark, 'x') + attr(mark, 'width');
    };

    fireEvent.pointerMove(wrapper, { clientX: x('2023') });
    expect(tooltip()?.textContent).toContain('2023');
    fireEvent.pointerMove(wrapper, { clientX: x('2025') });
    expect(tooltip()?.textContent).toContain('2025');

    fireEvent.pointerLeave(wrapper);
    expect(tooltip()).toBeNull();
  });
});

describe('gráficos: tamaño adaptable', () => {
  const observers: Array<() => void> = [];

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    observers.length = 0;
  });

  it('el dibujo toma el ancho del contenedor y lo sigue al redimensionarlo', () => {
    let width = 320;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      width,
      height: 260,
      left: 0,
      top: 0,
      right: width,
      bottom: 260,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }));
    const { container } = render(
      <BarChart {...base} series={[{ key: 'a', label: 'A', values: [1, 2, 3] }]} />,
    );
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('320');
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 320 260');

    width = 500;
    act(() => observers.forEach((callback) => callback()));

    expect(container.querySelector('svg')?.getAttribute('width')).toBe('500');
  });

  it('sin medir (servidor) usa un ancho por defecto', () => {
    const { container } = render(
      <LineChart {...base} series={[{ key: 'a', label: 'A', values: [1, 2, 3] }]} />,
    );

    expect(container.querySelector('svg')?.getAttribute('width')).toBe('640');
  });

  it('con poco ancho (móvil) salta etiquetas del eje X para que no se pisen', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      width: 300,
      height: 260,
      left: 0,
      top: 0,
      right: 300,
      bottom: 260,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }));
    const categories = Array.from({ length: 12 }, (_, index) => `T${index + 1} 2026`);
    const { container } = render(
      <BarChart
        {...base}
        categories={categories}
        series={[{ key: 'a', label: 'A', values: categories.map((_, index) => index) }]}
      />,
    );

    const xLabels = [...container.querySelectorAll('text')].filter((text) =>
      categories.includes(text.textContent ?? ''),
    );
    expect(xLabels.length).toBeLessThan(categories.length);
    expect(xLabels.length).toBeGreaterThan(1);
    // La última categoría (la más reciente) siempre se rotula.
    expect(xLabels.at(-1)?.textContent).toBe('T12 2026');
    // Y las etiquetas guardan siempre la misma distancia, también con la última: no se pisan.
    const indexes = xLabels.map((label) => categories.indexOf(label.textContent ?? ''));
    const gaps = new Set(indexes.slice(1).map((index, i) => index - (indexes[i] as number)));
    expect(gaps.size).toBe(1);
    expect([...gaps][0]).toBeGreaterThan(1);
  });
});
