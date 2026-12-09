// @vitest-environment jsdom
import { parseScreenerParams, type ScreenerQuery } from '@invertir/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screenerHref } from '@/lib/screener/href';
import { FilterPanel, type FilterPanelProps } from './filter-panel';

afterEach(cleanup);

const queryOf = (search = ''): ScreenerQuery =>
  parseScreenerParams(new URLSearchParams(search)).query;

const OPTIONS = {
  exchanges: ['NASDAQ', 'NYSE', 'LSE'],
  industries: ['Banks', 'Hotels, Restaurants & Leisure', 'Software'],
};

function setup(props: Partial<FilterPanelProps> & { search?: string } = {}) {
  const onApply = vi.fn<(query: ScreenerQuery) => void>();
  const { search = '', ...rest } = props;
  const utils = render(
    <FilterPanel
      query={queryOf(search)}
      options={OPTIONS}
      onApply={onApply}
      pending={false}
      {...rest}
    />,
  );
  const applied = () => {
    const query = onApply.mock.calls.at(-1)?.[0];
    if (!query) throw new Error('No se aplicó ninguna consulta');
    return screenerHref(query);
  };
  return { ...utils, onApply, applied };
}

const form = () => screen.getByRole('form', { name: 'Filtros' });
const apply = () => fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('controles', () => {
  it('tiene todos los controles pedidos', () => {
    setup();

    // Tipo.
    const kind = within(screen.getByRole('group', { name: 'Tipo' }));
    expect(kind.getAllByRole('radio').map((radio) => radio.parentElement?.textContent)).toEqual([
      'Todos',
      'Acciones',
      'ETF',
    ]);
    // Bolsa e industria, con las opciones de la respuesta.
    expect(
      within(screen.getByRole('group', { name: 'Bolsa' })).getAllByRole('checkbox'),
    ).toHaveLength(3);
    expect(
      within(screen.getByRole('group', { name: 'Industria' })).getAllByRole('checkbox'),
    ).toHaveLength(3);
    // Un rango (mínimo y máximo) por cada campo.
    for (const label of [
      'Capitalización',
      'P/E',
      'Rend. por dividendo',
      'Cambio % del día',
      'RSI (14)',
      'Desde el máximo de 52 semanas',
      'Volumen',
      '1 mes',
      '3 meses',
      '1 año',
    ]) {
      expect(screen.getByLabelText(`${label}, mínimo`)).toBeTruthy();
      expect(screen.getByLabelText(`${label}, máximo`)).toBeTruthy();
    }
    // Medias, «solo mis valores» y botones.
    for (const legend of [
      'Precio frente a la media de 50 sesiones',
      'Precio frente a la media de 200 sesiones',
    ]) {
      const group = within(screen.getByRole('group', { name: legend }));
      expect(group.getAllByRole('radio').map((radio) => radio.parentElement?.textContent)).toEqual([
        'Cualquiera',
        'Por encima',
        'Por debajo',
      ]);
    }
    expect(screen.getByRole('checkbox', { name: 'Solo mis valores' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Aplicar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Limpiar' })).toBeTruthy();
  });

  it('los rangos son campos numéricos con la unidad de la URL', () => {
    setup();

    const cap = screen.getByRole('group', { name: /^Capitalización/ });
    expect(cap.querySelector('legend')?.textContent).toBe('Capitalización(M USD)');
    expect(screen.getByLabelText('Capitalización, mínimo').getAttribute('type')).toBe('number');
    expect(
      screen.getByRole('group', { name: /^Rend\. por dividendo/ }).querySelector('legend')
        ?.textContent,
    ).toBe('Rend. por dividendo(%)');
    expect(
      screen.getByRole('group', { name: /^Volumen/ }).querySelector('legend')?.textContent,
    ).toBe('Volumen(acciones)');
    // Sin unidad (P/E, RSI): solo el nombre.
    expect(screen.getByRole('group', { name: /^P\/E/ }).querySelector('legend')?.textContent).toBe(
      'P/E',
    );
  });

  it('«Desde el máximo de 52 semanas» es un rango en % y explica que los valores son negativos', () => {
    setup();

    const group = screen.getByRole('group', { name: /^Desde el máximo de 52 semanas/ });
    expect(group.querySelector('legend')?.textContent).toBe('Desde el máximo de 52 semanas(%)');
    expect(
      screen.getByLabelText('Desde el máximo de 52 semanas, mínimo').getAttribute('type'),
    ).toBe('number');
    expect(
      within(group).getByText('Siempre es 0 o negativo: −5 = a menos del 5 % del máximo.'),
    ).toBeTruthy();
  });

  it('el atajo «Cerca de máximos» (maximo_min=-5) rellena el mínimo con −5', () => {
    setup({ search: 'maximo_min=-5&orden=maximo&vista=tecnico' });

    expect(
      (screen.getByLabelText('Desde el máximo de 52 semanas, mínimo') as HTMLInputElement).value,
    ).toBe('-5');
    expect(
      (screen.getByLabelText('Desde el máximo de 52 semanas, máximo') as HTMLInputElement).value,
    ).toBe('');
  });

  it('la distancia al máximo solo admite de −100 a 0: un positivo da error y no se aplica', () => {
    const { onApply } = setup();

    type('Desde el máximo de 52 semanas, mínimo', '5');
    apply();

    expect(screen.getByRole('alert').textContent).toBe('Debe estar entre -100 y 0.');
    expect(onApply).not.toHaveBeenCalled();
  });

  it('un mínimo negativo se aplica con su signo (maximo_min=-5)', () => {
    const { applied } = setup();

    type('Desde el máximo de 52 semanas, mínimo', '-5');
    apply();

    expect(applied()).toBe('/screener?maximo_min=-5');
  });

  it('la capitalización explica que va en millones: «10,000 = 10 mil M»', () => {
    setup();

    expect(screen.getByText('En millones de USD: 10,000 = 10 mil M.')).toBeTruthy();
  });

  it('empieza con lo que dice la URL', () => {
    setup({
      search:
        'tipo=etf&bolsa=NYSE&industria=Software&cap_min=10000&pe_max=25&sma200=debajo&ver=mios',
    });

    expect((screen.getByRole('radio', { name: 'ETF' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'NYSE' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'NASDAQ' }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect((screen.getByRole('checkbox', { name: 'Software' }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByLabelText('Capitalización, mínimo') as HTMLInputElement).value).toBe(
      '10000',
    );
    expect((screen.getByLabelText('P/E, máximo') as HTMLInputElement).value).toBe('25');
    const sma200 = within(screen.getByRole('group', { name: /media de 200/ }));
    expect((sma200.getByRole('radio', { name: 'Por debajo' }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect(
      (screen.getByRole('checkbox', { name: 'Solo mis valores' }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it('sin opciones (la API no respondió) no hay listas de bolsas ni industrias, pero sí lo demás', () => {
    setup({ options: null });

    expect(screen.queryByRole('group', { name: 'Bolsa' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Industria' })).toBeNull();
    expect(screen.getByLabelText('P/E, mínimo')).toBeTruthy();
  });

  it('lo marcado en la URL que ya no está entre las opciones sigue saliendo, para poder quitarlo', () => {
    setup({ search: 'industria=Industria%20antigua' });

    const box = screen.getByRole('checkbox', { name: 'Industria antigua' }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    apply();
  });
});

describe('Aplicar', () => {
  it('sin tocar nada aplica la consulta por defecto', () => {
    const { applied } = setup();

    apply();

    expect(applied()).toBe('/screener');
  });

  it('navega a la URL con todos los filtros, escrita con el serializador de shared', () => {
    const { applied } = setup();

    fireEvent.click(screen.getByRole('radio', { name: 'Acciones' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'NYSE' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'NASDAQ' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hotels, Restaurants & Leisure' }));
    type('Capitalización, mínimo', '10000');
    type('P/E, máximo', '25.5');
    type('RSI (14), mínimo', '70');
    fireEvent.click(
      within(screen.getByRole('group', { name: /media de 50/ })).getByRole('radio', {
        name: 'Por encima',
      }),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Solo mis valores' }));
    apply();

    expect(applied()).toBe(
      '/screener?tipo=accion&bolsa=NASDAQ&bolsa=NYSE&industria=Hotels%2C%20Restaurants%20%26%20Leisure&cap_min=10000&pe_max=25.5&rsi_min=70&sma50=encima&ver=mios',
    );
  });

  it('conserva el orden y la vista de la URL', () => {
    const { applied } = setup({ search: 'orden=rsi&dir=asc&vista=tecnico' });

    type('P/E, máximo', '20');
    apply();

    expect(applied()).toBe('/screener?pe_max=20&orden=rsi&dir=asc&vista=tecnico');
  });

  it('quitar lo marcado lo quita de la URL', () => {
    const { applied } = setup({ search: 'tipo=etf&pe_max=20&ver=mios' });

    fireEvent.click(screen.getByRole('radio', { name: 'Todos' }));
    type('P/E, máximo', '');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Solo mis valores' }));
    apply();

    expect(applied()).toBe('/screener');
  });

  it('con el formulario (Intro) también se aplica', () => {
    const { applied } = setup();

    type('P/E, máximo', '12');
    fireEvent.submit(form());

    expect(applied()).toBe('/screener?pe_max=12');
  });

  it('mientras navega, «Aplicar» y «Limpiar» están desactivados', () => {
    setup({ pending: true, search: 'pe_max=20' });

    expect((screen.getByRole('button', { name: 'Aplicar' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('button', { name: 'Limpiar' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

describe('validación', () => {
  it('un número fuera de los límites enseña el error y no aplica', () => {
    const { onApply } = setup();

    type('RSI (14), máximo', '150');
    apply();

    const field = screen.getByLabelText('RSI (14), máximo') as HTMLInputElement;
    expect(screen.getByRole('alert').textContent).toBe('Debe estar entre 0 y 100.');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    // El foco va al primer campo con error: el del RSI.
    expect(screen.getByRole('group', { name: /^RSI/ }).contains(document.activeElement)).toBe(true);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('un mínimo mayor que el máximo no se aplica', () => {
    const { onApply } = setup();

    type('P/E, mínimo', '30');
    type('P/E, máximo', '10');
    apply();

    expect(screen.getByRole('alert').textContent).toBe(
      'El mínimo no puede ser mayor que el máximo.',
    );
    expect(onApply).not.toHaveBeenCalled();
  });

  it('al corregirlo el error desaparece y se puede aplicar', () => {
    const { applied } = setup();
    type('RSI (14), máximo', '150');
    expect(screen.getByRole('alert')).toBeTruthy();

    type('RSI (14), máximo', '30');
    expect(screen.queryByRole('alert')).toBeNull();
    apply();

    expect(applied()).toBe('/screener?rsi_max=30');
  });
});

describe('Limpiar', () => {
  it('quita todos los filtros, conserva el orden y la vista y vacía el formulario', () => {
    const { applied } = setup({ search: 'tipo=etf&pe_max=20&ver=mios&orden=pe&vista=tecnico' });

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }));

    expect(applied()).toBe('/screener?orden=pe&vista=tecnico');
    expect((screen.getByLabelText('P/E, máximo') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('radio', { name: 'Todos' }) as HTMLInputElement).checked).toBe(true);
    expect(
      (screen.getByRole('checkbox', { name: 'Solo mis valores' }) as HTMLInputElement).checked,
    ).toBe(false);
  });

  it('sin filtros ni nada escrito está desactivado; al escribir algo se activa', () => {
    setup();
    const clear = screen.getByRole('button', { name: 'Limpiar' }) as HTMLButtonElement;
    expect(clear.disabled).toBe(true);

    type('P/E, máximo', '5');

    expect(clear.disabled).toBe(false);
  });
});

describe('industrias', () => {
  const industries = Array.from(
    { length: 25 },
    (_, index) => `Industria ${String(index).padStart(2, '0')}`,
  );

  it('con 10 o menos no hay buscador', () => {
    setup({ options: { exchanges: [], industries: industries.slice(0, 10) } });

    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('con más de 10 hay un buscador que filtra la lista sin perder lo marcado', () => {
    const { applied } = setup({ options: { exchanges: [], industries } });
    const search = screen.getByRole('searchbox', { name: 'Buscar industria' });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Industria 03' }));
    fireEvent.change(search, { target: { value: 'industria 2' } });

    const list = within(screen.getByRole('group', { name: /^Industria/ }));
    expect(list.getAllByRole('checkbox').map((box) => box.parentElement?.textContent)).toEqual([
      'Industria 20',
      'Industria 21',
      'Industria 22',
      'Industria 23',
      'Industria 24',
    ]);
    fireEvent.click(list.getByRole('checkbox', { name: 'Industria 21' }));
    apply();

    expect(applied()).toBe('/screener?industria=Industria%2003&industria=Industria%2021');
  });

  it('una búsqueda sin resultados lo dice', () => {
    setup({ options: { exchanges: [], industries } });

    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar industria' }), {
      target: { value: 'zzz' },
    });

    expect(screen.getByText('Nada coincide con la búsqueda.')).toBeTruthy();
  });

  it('como mucho 20 a la vez: el resto de casillas se desactivan y se explica', () => {
    setup({ options: { exchanges: [], industries } });

    for (const name of industries.slice(0, 20)) {
      fireEvent.click(screen.getByRole('checkbox', { name }));
    }

    expect(
      (screen.getByRole('checkbox', { name: 'Industria 20' }) as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('checkbox', { name: 'Industria 19' }) as HTMLInputElement).disabled,
    ).toBe(false);
    expect(screen.getByText('Máximo 20 a la vez: desmarca alguna para elegir otra.')).toBeTruthy();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Industria 19' }));
    expect(
      (screen.getByRole('checkbox', { name: 'Industria 20' }) as HTMLInputElement).disabled,
    ).toBe(false);
  });
});
