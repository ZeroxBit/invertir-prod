// @vitest-environment jsdom
import type { PortfolioTransaction, TransactionsResponse } from '@invertir/shared';
import { TRANSACTIONS_DEFAULT_LIMIT } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { describeTransaction, TransactionsSection } from './transactions';
import { CSPX, SAP, insufficientQuantityBody, makeTransaction } from './test-fixtures';

const api = vi.hoisted(() => ({
  getPortfolioTransactions: vi.fn(),
  deleteTransaction: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  ...api,
}));

beforeEach(() => {
  api.getPortfolioTransactions.mockReset();
  api.deleteTransaction.mockReset();
});

afterEach(cleanup);

const page = (
  items: PortfolioTransaction[],
  nextCursor: string | null = null,
): TransactionsResponse => ({ items, nextCursor });

const buy = makeTransaction({ id: 1, date: '2026-11-03', quantity: '10', price: '150' });
const sell = makeTransaction({
  id: 2,
  type: 'sell',
  date: '2026-11-20',
  quantity: '4',
  price: '190.5',
  fee: '1.25',
});
const dividend = makeTransaction({
  id: 3,
  type: 'dividend',
  date: '2026-11-25',
  quantity: null,
  price: null,
  amount: '12.4',
  fee: '2',
});
const split = makeTransaction({
  id: 4,
  instrument: CSPX,
  type: 'split',
  date: '2026-10-01',
  quantity: null,
  price: null,
  fee: '0',
  splitFrom: 1,
  splitTo: 4,
});

interface Props {
  symbols?: string[];
  version?: number;
  onEdit?: (transaction: PortfolioTransaction) => void;
  onDeleted?: () => void;
}

function renderSection({
  symbols = ['AAPL', 'CSPX.L'],
  version = 0,
  onEdit,
  onDeleted,
}: Props = {}) {
  const handlers = { onEdit: onEdit ?? vi.fn(), onDeleted: onDeleted ?? vi.fn() };
  const view = render(<TransactionsSection symbols={symbols} version={version} {...handlers} />);
  return {
    ...view,
    ...handlers,
    update: (next: Props) =>
      view.rerender(
        <TransactionsSection
          symbols={next.symbols ?? symbols}
          version={next.version ?? version}
          {...handlers}
        />,
      ),
  };
}

const items = () => screen.queryAllByTestId('transaction-item');
const lastCall = () => api.getPortfolioTransactions.mock.calls.at(-1)?.[0];

describe('describeTransaction', () => {
  it('dice qué operación es, con su fecha', () => {
    expect(describeTransaction(buy)).toBe('compra de 10 AAPL del 3 nov 2026');
    expect(describeTransaction(sell)).toBe('venta de 4 AAPL del 20 nov 2026');
    expect(describeTransaction(dividend)).toBe('dividendo de AAPL del 25 nov 2026');
    expect(describeTransaction(split)).toBe('split de CSPX.L (1 a 4) del 1 oct 2026');
  });
});

describe('TransactionsSection: lista', () => {
  it('muestra cada operación con sus importes exactos en la divisa del instrumento', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy, sell, dividend, split]));
    renderSection();
    expect(screen.getByText('Cargando operaciones…')).toBeTruthy();

    await act(async () => {});

    expect(items()).toHaveLength(4);
    expect(items()[0]!.textContent).toContain('Compra');
    expect(items()[0]!.textContent).toContain('10 × 150.00 USD = 1,500.00 USD');
    expect(items()[1]!.textContent).toContain('4 × 190.50 USD = 762.00 USD');
    expect(items()[1]!.textContent).toContain('comisión 1.25 USD');
    expect(items()[2]!.textContent).toContain('Importe 12.40 USD');
    expect(items()[2]!.textContent).toContain('retención 2.00 USD');
    expect(items()[3]!.textContent).toContain('De 1 a 4 acciones');
    expect(within(items()[0]!).getByRole('link', { name: 'AAPL' }).getAttribute('href')).toBe(
      '/instrumento/AAPL',
    );
    expect(screen.getByText('4 operaciones cargadas')).toBeTruthy();
  });

  it('pide la primera página con el límite por defecto', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy]));
    renderSection();
    await act(async () => {});
    expect(lastCall()).toEqual({
      symbol: undefined,
      type: undefined,
      limit: TRANSACTIONS_DEFAULT_LIMIT,
    });
  });

  it('muestra el tipo de cambio fijado y la nota', async () => {
    api.getPortfolioTransactions.mockResolvedValue(
      page([makeTransaction({ id: 9, instrument: SAP, fxRate: '1.0850', note: 'Plan de ahorro' })]),
    );
    renderSection();
    await act(async () => {});
    expect(items()[0]!.textContent).toContain('Tipo de cambio fijado: 1.085 USD');
    expect(items()[0]!.textContent).toContain('Nota: Plan de ahorro');
  });

  it('sin operaciones lo dice', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([]));
    renderSection();
    await act(async () => {});
    expect(screen.getByTestId('no-transactions').textContent).toBe(
      'Todavía no hay operaciones registradas.',
    );
  });

  it('si la API falla ofrece reintentar', async () => {
    api.getPortfolioTransactions.mockRejectedValueOnce(new ApiError(0, null));
    api.getPortfolioTransactions.mockResolvedValueOnce(page([buy]));
    renderSection();
    await act(async () => {});

    expect(screen.getByRole('alert').textContent).toContain(
      'No se pudieron cargar las operaciones.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await act(async () => {});
    expect(items()).toHaveLength(1);
  });

  it('vuelve a pedir la lista cuando cambia la versión (se guardó o borró algo)', async () => {
    api.getPortfolioTransactions.mockResolvedValueOnce(page([buy]));
    const view = renderSection({ version: 0 });
    await act(async () => {});
    expect(api.getPortfolioTransactions).toHaveBeenCalledTimes(1);

    api.getPortfolioTransactions.mockResolvedValueOnce(page([sell, buy]));
    view.update({ version: 1 });
    // Mientras llega la nueva, se siguen viendo las filas de antes.
    expect(items()).toHaveLength(1);
    await act(async () => {});
    expect(api.getPortfolioTransactions).toHaveBeenCalledTimes(2);
    expect(items()).toHaveLength(2);
  });
});

describe('TransactionsSection: paginación', () => {
  it('"Cargar más" pide la siguiente página con el cursor y la añade al final', async () => {
    api.getPortfolioTransactions.mockResolvedValueOnce(page([buy, sell], 'cursor-1'));
    renderSection();
    await act(async () => {});
    expect(items()).toHaveLength(2);

    api.getPortfolioTransactions.mockResolvedValueOnce(page([dividend], null));
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cargando…' }).disabled).toBe(
      true,
    );
    await act(async () => {});

    expect(lastCall()).toEqual({
      symbol: undefined,
      type: undefined,
      cursor: 'cursor-1',
      limit: TRANSACTIONS_DEFAULT_LIMIT,
    });
    expect(items().map((item) => item.getAttribute('data-id'))).toEqual(['1', '2', '3']);
    // Ya no hay más páginas.
    expect(screen.queryByRole('button', { name: /Cargar más|Cargando/ })).toBeNull();
  });

  it('sin siguiente página no hay botón', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy], null));
    renderSection();
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();
  });

  it('si falla cargar más, lo dice, conserva lo que ya había y deja reintentar', async () => {
    api.getPortfolioTransactions.mockResolvedValueOnce(page([buy], 'cursor-1'));
    renderSection();
    await act(async () => {});

    api.getPortfolioTransactions.mockRejectedValueOnce(new ApiError(500, null));
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    await act(async () => {});
    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar más');
    expect(items()).toHaveLength(1);

    api.getPortfolioTransactions.mockResolvedValueOnce(page([sell], null));
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    await act(async () => {});
    expect(items()).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('no pide dos veces la misma página con clics repetidos', async () => {
    api.getPortfolioTransactions.mockResolvedValueOnce(page([buy], 'cursor-1'));
    renderSection();
    await act(async () => {});

    api.getPortfolioTransactions.mockImplementationOnce(() => new Promise(() => {}));
    const more = screen.getByRole('button', { name: 'Cargar más' });
    fireEvent.click(more);
    fireEvent.click(more);
    expect(api.getPortfolioTransactions).toHaveBeenCalledTimes(2);
  });
});

describe('TransactionsSection: filtros', () => {
  it('ofrece los símbolos y los tipos, y filtra por instrumento', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy]));
    renderSection({ symbols: ['CSPX.L', 'AAPL', 'AAPL'] });
    await act(async () => {});

    const select = screen.getByLabelText('Instrumento') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual(['', 'AAPL', 'CSPX.L']);
    expect(screen.queryByRole('button', { name: 'Quitar filtros' })).toBeNull();

    fireEvent.change(select, { target: { value: 'AAPL' } });
    await act(async () => {});
    expect(lastCall()).toMatchObject({ symbol: 'AAPL', type: undefined });
    expect(screen.getByRole('button', { name: 'Quitar filtros' })).toBeTruthy();
  });

  it('filtra por tipo con los nombres en español', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([sell]));
    renderSection();
    await act(async () => {});

    const select = screen.getByLabelText('Tipo') as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Todos',
      'Compra',
      'Venta',
      'Dividendo',
      'Split',
    ]);
    fireEvent.change(select, { target: { value: 'sell' } });
    await act(async () => {});
    expect(lastCall()).toMatchObject({ symbol: undefined, type: 'sell' });
  });

  it('combina filtros, empieza de nuevo (sin cursor) y "Quitar filtros" los deja como al principio', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy], 'cursor-1'));
    renderSection();
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    await act(async () => {});
    expect(lastCall()).toMatchObject({ cursor: 'cursor-1' });

    fireEvent.change(screen.getByLabelText('Instrumento'), { target: { value: 'AAPL' } });
    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: 'buy' } });
    await act(async () => {});
    expect(lastCall()).toEqual({
      symbol: 'AAPL',
      type: 'buy',
      limit: TRANSACTIONS_DEFAULT_LIMIT,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Quitar filtros' }));
    await act(async () => {});
    expect(lastCall()).toEqual({
      symbol: undefined,
      type: undefined,
      limit: TRANSACTIONS_DEFAULT_LIMIT,
    });
    expect((screen.getByLabelText('Instrumento') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('Tipo') as HTMLSelectElement).value).toBe('');
  });

  it('sin resultados con filtros lo dice distinto que sin operaciones', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([]));
    renderSection();
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: 'dividend' } });
    await act(async () => {});
    expect(screen.getByTestId('no-transactions').textContent).toBe(
      'No hay operaciones con esos filtros.',
    );
  });

  it('una respuesta atrasada de otros filtros no pisa la lista actual', async () => {
    let finishOld: (value: TransactionsResponse) => void = () => {};
    api.getPortfolioTransactions.mockImplementationOnce(
      () => new Promise<TransactionsResponse>((resolve) => (finishOld = resolve)),
    );
    renderSection();

    api.getPortfolioTransactions.mockResolvedValueOnce(page([sell]));
    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: 'sell' } });
    await act(async () => {});
    await act(async () => finishOld(page([buy])));

    expect(items().map((item) => item.getAttribute('data-id'))).toEqual(['2']);
  });
});

describe('TransactionsSection: editar y borrar', () => {
  it('"Editar" entrega la operación para abrirla en el formulario', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy, sell]));
    const { onEdit } = renderSection();
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: 'Editar venta de 4 AAPL del 20 nov 2026' }));
    expect(onEdit).toHaveBeenCalledWith(sell);
  });

  it('"Borrar" pide confirmación diciendo qué se borra y no borra todavía', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy]));
    renderSection();
    await act(async () => {});

    fireEvent.click(
      screen.getByRole('button', { name: 'Borrar compra de 10 AAPL del 3 nov 2026' }),
    );

    const dialog = screen.getByRole('dialog', { name: '¿Borrar esta operación?' });
    expect(dialog.textContent).toContain('Se borrará la compra de 10 AAPL del 3 nov 2026.');
    expect(dialog.textContent).toContain('No se puede deshacer');
    expect(api.deleteTransaction).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.deleteTransaction).not.toHaveBeenCalled();
  });

  it('al confirmar borra, cierra y avisa para que se recargue todo', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy]));
    api.deleteTransaction.mockResolvedValue(undefined);
    const { onDeleted } = renderSection();
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: /^Borrar compra/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Borrar operación' }));
    });

    expect(api.deleteTransaction).toHaveBeenCalledWith(1);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('un 409 al borrar (dejaría una venta sin cubrir) se muestra en el diálogo, que sigue abierto', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy]));
    api.deleteTransaction.mockRejectedValue(
      new ApiError(
        409,
        insufficientQuantityBody({
          message: 'No puedes borrar esta compra: dejaría sin cubrir una venta posterior.',
        }),
      ),
    );
    const { onDeleted } = renderSection();
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: /^Borrar compra/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Borrar operación' }));
    });

    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe(
      'No puedes borrar esta compra: dejaría sin cubrir una venta posterior.',
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Borrar operación' }).disabled,
    ).toBe(false);
  });

  it('un fallo desconocido al borrar tiene un mensaje general', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy]));
    api.deleteTransaction.mockRejectedValue(new Error('boom'));
    renderSection();
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: /^Borrar compra/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Borrar operación' }));
    });
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe(
      'No se pudo borrar la operación. Inténtalo de nuevo.',
    );
  });

  it('no se borra dos veces con clics repetidos', async () => {
    api.getPortfolioTransactions.mockResolvedValue(page([buy]));
    let finish: () => void = () => {};
    api.deleteTransaction.mockImplementation(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    renderSection();
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: /^Borrar compra/ }));
    const confirm = screen.getByRole('button', { name: 'Borrar operación' });
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    expect(api.deleteTransaction).toHaveBeenCalledTimes(1);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Borrando…' }).disabled).toBe(
      true,
    );
    await act(async () => finish());
  });
});
