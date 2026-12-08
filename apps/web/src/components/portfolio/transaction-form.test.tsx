// @vitest-environment jsdom
import type { PortfolioTransaction } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { todayLocal } from '@/lib/portfolio/form';
import { AAPL, CSPX, SAP, insufficientQuantityBody, makeTransaction } from './test-fixtures';
import { TransactionForm, type TransactionFormProps } from './transaction-form';

const api = vi.hoisted(() => ({
  createTransaction: vi.fn(),
  updateTransaction: vi.fn(),
  searchInstruments: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  ...api,
}));

const TODAY = todayLocal();

beforeEach(() => {
  api.createTransaction.mockReset();
  api.updateTransaction.mockReset();
  api.searchInstruments.mockReset();
  api.createTransaction.mockImplementation(async () => makeTransaction({ id: 99 }));
});

afterEach(cleanup);

function renderForm(props: Partial<TransactionFormProps> = {}) {
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <TransactionForm instrument={AAPL} onSaved={onSaved} onCancel={onCancel} {...props} />,
  );
  return { ...view, onSaved, onCancel };
}

const field = (name: RegExp | string) => screen.getByLabelText(name) as HTMLInputElement;
const type = (name: RegExp | string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const pick = (label: string) => fireEvent.click(screen.getByRole('radio', { name: label }));
const submit = () => fireEvent.click(screen.getByRole('button', { name: /^Guardar/ }));

async function submitAndWait() {
  await act(async () => {
    submit();
  });
}

describe('TransactionForm: compra', () => {
  it('empieza como compra de hoy, con el instrumento puesto y sin fechas futuras', () => {
    renderForm();

    expect(screen.getByRole('radio', { name: 'Compra' })).toHaveProperty('checked', true);
    expect(screen.getByTestId('picked-instrument').textContent).toContain('AAPL');
    expect(field('Fecha').value).toBe(TODAY);
    expect(field('Fecha').max).toBe(TODAY);
    expect(screen.queryByTestId('api-error')).toBeNull();
  });

  it('muestra la divisa junto a cada importe', () => {
    renderForm();
    const priceField = field('Precio por unidad').parentElement;
    const feeField = field(/^Comisión/).parentElement;
    expect(priceField?.textContent).toContain('USD');
    expect(feeField?.textContent).toContain('USD');
  });

  it('calcula el total mientras se escribe, con decimales exactos (coma o punto)', () => {
    renderForm();
    expect(screen.queryByTestId('transaction-total')).toBeNull();

    type(/^Cantidad/, '10,5');
    type('Precio por unidad', '150.25');
    expect(screen.getByTestId('transaction-total').textContent).toContain(
      'Costo total (con comisión)',
    );
    expect(screen.getByTestId('transaction-total').textContent).toContain('USD 1,577.63');

    type(/^Comisión/, '1');
    expect(screen.getByTestId('transaction-total').textContent).toContain('USD 1,578.63');
  });

  it('envía los importes como texto canónico y avisa con lo que devolvió la API', async () => {
    const saved = makeTransaction({ id: 99 });
    api.createTransaction.mockResolvedValue(saved);
    const { onSaved } = renderForm();

    type(/^Cantidad/, '10,5');
    type('Precio por unidad', '150.250');
    type(/^Comisión/, '1.00');
    fireEvent.change(screen.getByLabelText(/^Nota/), { target: { value: 'Primera compra' } });
    await submitAndWait();

    expect(api.createTransaction).toHaveBeenCalledTimes(1);
    expect(api.createTransaction).toHaveBeenCalledWith({
      symbol: 'AAPL',
      type: 'buy',
      date: TODAY,
      quantity: '10.5',
      price: '150.25',
      fee: '1',
      note: 'Primera compra',
    });
    expect(onSaved).toHaveBeenCalledWith(saved);
  });

  it('cancelar no guarda nada', () => {
    const { onCancel } = renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalled();
    expect(api.createTransaction).not.toHaveBeenCalled();
  });
});

describe('TransactionForm: venta', () => {
  it('cambia el total a "Ingreso neto" y envía type "sell"', async () => {
    renderForm();
    pick('Venta');

    type(/^Cantidad/, '2');
    type('Precio por unidad', '190');
    type(/^Comisión/, '1.5');
    expect(screen.getByTestId('transaction-total').textContent).toContain(
      'Ingreso neto (sin comisión)',
    );
    expect(screen.getByTestId('transaction-total').textContent).toContain('USD 378.50');

    await submitAndWait();
    expect(api.createTransaction).toHaveBeenCalledWith({
      symbol: 'AAPL',
      type: 'sell',
      date: TODAY,
      quantity: '2',
      price: '190',
      fee: '1.5',
    });
  });
});

describe('TransactionForm: dividendo', () => {
  it('pide el importe (no cantidad ni precio), con retención opcional', async () => {
    renderForm();
    pick('Dividendo');

    expect(screen.queryByLabelText(/^Cantidad/)).toBeNull();
    expect(screen.queryByLabelText('Precio por unidad')).toBeNull();
    expect(screen.getByLabelText(/^Retención o comisión/)).toBeTruthy();

    type(/^Importe total recibido/, '12,34');
    type(/^Retención o comisión/, '2');
    expect(screen.getByTestId('transaction-total').textContent).toContain('Dividendo neto');
    expect(screen.getByTestId('transaction-total').textContent).toContain('USD 10.34');

    await submitAndWait();
    expect(api.createTransaction).toHaveBeenCalledWith({
      symbol: 'AAPL',
      type: 'dividend',
      date: TODAY,
      amount: '12.34',
      fee: '2',
    });
  });

  it('un dividendo en peniques avisa de que el importe va en peniques', () => {
    renderForm({ instrument: CSPX });
    pick('Dividendo');
    expect(screen.getByRole('note').textContent).toContain('peniques');
  });
});

describe('TransactionForm: split', () => {
  it('pide "de N a M" con un ejemplo que se actualiza, sin total', async () => {
    renderForm();
    pick('Split');

    expect(screen.queryByLabelText(/^Cantidad/)).toBeNull();
    expect(screen.queryByLabelText(/^Comisión/)).toBeNull();
    expect(screen.getByTestId('split-example').textContent).toContain('Ejemplo: de 1 a 4');

    type(/^De /, '1');
    type(/^A /, '4');
    expect(screen.getByTestId('split-example').textContent).toBe(
      'División: cada 1 acción pasa a ser 4. Con 10 acciones tendrías 40.',
    );
    expect(screen.queryByTestId('transaction-total')).toBeNull();

    await submitAndWait();
    expect(api.createTransaction).toHaveBeenCalledWith({
      symbol: 'AAPL',
      type: 'split',
      date: TODAY,
      splitFrom: 1,
      splitTo: 4,
    });
  });

  it('rechaza decimales, ceros y números iguales', async () => {
    renderForm();
    pick('Split');

    type(/^De /, '1,5');
    type(/^A /, '0');
    await submitAndWait();
    expect(screen.getByText('Escribe un número entero, sin decimales')).toBeTruthy();
    expect(screen.getByText('Debe ser mayor que cero')).toBeTruthy();

    type(/^De /, '2');
    type(/^A /, '2');
    expect(screen.getByText('Debe ser distinto del número de antes')).toBeTruthy();
    expect(api.createTransaction).not.toHaveBeenCalled();
  });
});

describe('TransactionForm: divisa y tipo de cambio', () => {
  it('con un instrumento en dólares no hay opciones avanzadas ni aviso de peniques', () => {
    renderForm({ instrument: AAPL });
    expect(screen.queryByText('Opciones avanzadas')).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('GBX avisa de que los importes van en peniques (100 GBX = 1 GBP)', () => {
    renderForm({ instrument: CSPX });
    const note = screen.getByRole('note');
    expect(note.textContent).toContain('peniques (GBX)');
    expect(note.textContent).toContain('100 GBX = 1 GBP');
    expect(field('Precio por unidad').parentElement?.textContent).toContain('GBX');
  });

  it('en GBX el total lleva su equivalente en libras ("GBX 83,000.00 = GBP 830.00")', () => {
    renderForm({ instrument: CSPX });
    expect(screen.queryByTestId('transaction-total-pounds')).toBeNull();

    type(/^Cantidad/, '2');
    type('Precio por unidad', '41500');

    const total = screen.getByTestId('transaction-total');
    expect(total.textContent).toContain('GBX 83,000.00 = GBP 830.00');
    expect(screen.getByTestId('transaction-total-pounds').textContent).toBe(' = GBP 830.00');

    // Con comisión y con céntimos de penique el equivalente es exacto, sin coma flotante.
    type('Precio por unidad', '41500.5');
    type(/^Comisión/, '1.5');
    expect(screen.getByTestId('transaction-total').textContent).toContain(
      'GBX 83,002.50 = GBP 830.03',
    );
  });

  it('un dividendo en GBX también lo lleva y en una divisa normal no hay equivalente', () => {
    const { unmount } = renderForm({ instrument: CSPX });
    pick('Dividendo');
    type(/^Importe total/, '250');
    expect(screen.getByTestId('transaction-total').textContent).toContain('GBX 250.00 = GBP 2.50');
    unmount();

    renderForm({ instrument: AAPL });
    type(/^Cantidad/, '2');
    type('Precio por unidad', '150');
    expect(screen.getByTestId('transaction-total').textContent).toContain('USD 300.00');
    expect(screen.queryByTestId('transaction-total-pounds')).toBeNull();
  });

  it('otra divisa ofrece el tipo de cambio como opción avanzada, vacía por defecto', () => {
    renderForm({ instrument: SAP });
    expect(screen.getByText('Opciones avanzadas')).toBeTruthy();
    const fx = field(/^Tipo de cambio/);
    expect(fx.value).toBe('');
    expect(fx.placeholder).toBe('Automático');
    expect(fx.closest('details')?.textContent).toContain('cierre diario de EUR/USD');
  });

  it('envía el tipo de cambio solo si se escribió', async () => {
    renderForm({ instrument: SAP });
    type(/^Cantidad/, '3');
    type('Precio por unidad', '120');
    await submitAndWait();
    expect(api.createTransaction.mock.calls[0]?.[0]).not.toHaveProperty('fxRate');

    api.createTransaction.mockClear();
    type(/^Tipo de cambio/, '1.0850');
    await submitAndWait();
    expect(api.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ symbol: 'SAP', fxRate: '1.085' }),
    );
  });
});

describe('TransactionForm: validación', () => {
  it('no envía si falta algo: muestra los errores y enfoca el primer campo', async () => {
    renderForm();
    await submitAndWait();

    expect(api.createTransaction).not.toHaveBeenCalled();
    expect(screen.getAllByText('Escribe un número')).toHaveLength(2);
    expect(document.activeElement).toBe(field(/^Cantidad/));
    expect(field(/^Cantidad/).getAttribute('aria-invalid')).toBe('true');
  });

  it('pide elegir el instrumento si no hay uno', async () => {
    renderForm({ instrument: null });
    type(/^Cantidad/, '1');
    type('Precio por unidad', '1');
    await submitAndWait();

    expect(screen.getByText('Elige el instrumento')).toBeTruthy();
    expect(api.createTransaction).not.toHaveBeenCalled();
  });

  it('un número ambiguo como "1,234" no se interpreta: pide aclararlo', async () => {
    renderForm();
    type(/^Cantidad/, '1,234');
    type('Precio por unidad', '10');
    fireEvent.blur(field(/^Cantidad/));

    expect(screen.getByText(/es ambiguo/).textContent).toContain('1234');
    expect(screen.getByText(/es ambiguo/).textContent).toContain('1.234');
    expect(screen.queryByTestId('transaction-total')).toBeNull();

    await submitAndWait();
    expect(api.createTransaction).not.toHaveBeenCalled();

    type(/^Cantidad/, '1.234');
    await submitAndWait();
    expect(api.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: '1.234', price: '10' }),
    );
  });

  it('un error se muestra al salir del campo, no mientras se escribe por primera vez', () => {
    renderForm();
    type(/^Cantidad/, 'abc');
    expect(screen.queryByText(/Escribe solo números/)).toBeNull();
    fireEvent.blur(field(/^Cantidad/));
    expect(screen.getByText(/Escribe solo números/)).toBeTruthy();
  });

  it('no admite una fecha futura', async () => {
    renderForm();
    type(/^Cantidad/, '1');
    type('Precio por unidad', '1');
    type('Fecha', '2999-01-01');
    await submitAndWait();

    expect(screen.getByText('No puede ser una fecha futura')).toBeTruthy();
    expect(api.createTransaction).not.toHaveBeenCalled();
  });

  it('cuenta los caracteres de la nota', () => {
    renderForm();
    fireEvent.change(screen.getByLabelText(/^Nota/), { target: { value: 'hola' } });
    expect(screen.getByText('4 de 500 caracteres')).toBeTruthy();
  });
});

describe('TransactionForm: errores de la API', () => {
  function fillBuy() {
    type(/^Cantidad/, '25');
    type('Precio por unidad', '150');
  }

  it('un 409 explica cuánto había y cuánto se pide vender, sin perder lo escrito', async () => {
    const body = insufficientQuantityBody({
      message: 'No tenías suficientes acciones de AAPL el 3 nov 2026.',
      available: '10',
      requested: '25',
    });
    api.createTransaction.mockRejectedValue(new ApiError(409, body));
    const { onSaved } = renderForm();
    pick('Venta');
    fillBuy();
    type(/^Comisión/, '2');
    await submitAndWait();

    const alert = screen.getByTestId('api-error');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('No tenías suficientes acciones de AAPL el 3 nov 2026.');
    expect(alert.textContent).toContain('AAPL: el 3 nov 2026 tenías 10 y se intentan vender 25');
    expect(onSaved).not.toHaveBeenCalled();
    // Sigue todo lo escrito y se puede corregir.
    expect(field(/^Cantidad/).value).toBe('25');
    expect(field('Precio por unidad').value).toBe('150');
    expect(field(/^Comisión/).value).toBe('2');
    expect(screen.getByRole('radio', { name: 'Venta' })).toHaveProperty('checked', true);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Guardar operación' }).disabled,
    ).toBe(false);
  });

  it('un 409 sin detalles muestra solo el mensaje de la API', async () => {
    api.createTransaction.mockRejectedValue(
      new ApiError(409, { statusCode: 409, message: 'Conflicto con otras operaciones.' }),
    );
    renderForm();
    fillBuy();
    await submitAndWait();
    expect(screen.getByTestId('api-error').textContent).toBe('Conflicto con otras operaciones.');
  });

  it('un 400 muestra el mensaje en español de la API y conserva lo escrito', async () => {
    api.createTransaction.mockRejectedValue(
      new ApiError(400, {
        statusCode: 400,
        message: ['price debe ser un número', 'date inválida'],
      }),
    );
    renderForm();
    fillBuy();
    await submitAndWait();

    expect(screen.getByTestId('api-error').textContent).toBe(
      'price debe ser un número. date inválida',
    );
    expect(field(/^Cantidad/).value).toBe('25');
  });

  it('si la API está caída, lo dice y sugiere reintentar', async () => {
    api.createTransaction.mockRejectedValue(
      new ApiError(0, null, { kind: 'network', message: 'No se pudo conectar con la API' }),
    );
    renderForm();
    fillBuy();
    await submitAndWait();
    expect(screen.getByTestId('api-error').textContent).toContain('No se pudo conectar con la API');
    expect(screen.getByTestId('api-error').textContent).toContain('inténtalo de nuevo');
  });

  it('un fallo desconocido tiene un mensaje general', async () => {
    api.createTransaction.mockRejectedValue(new Error('boom'));
    renderForm();
    fillBuy();
    await submitAndWait();
    expect(screen.getByTestId('api-error').textContent).toBe(
      'No se pudo guardar la operación. Inténtalo de nuevo.',
    );
  });

  it('el error desaparece al seguir editando', async () => {
    api.createTransaction.mockRejectedValue(new ApiError(400, { statusCode: 400, message: 'Mal' }));
    renderForm();
    fillBuy();
    await submitAndWait();
    expect(screen.getByTestId('api-error')).toBeTruthy();

    type(/^Cantidad/, '5');
    expect(screen.queryByTestId('api-error')).toBeNull();
  });
});

describe('TransactionForm: un solo envío', () => {
  it('no se puede enviar dos veces mientras se guarda', async () => {
    let finish: (value: PortfolioTransaction) => void = () => {};
    api.createTransaction.mockImplementation(
      () => new Promise<PortfolioTransaction>((resolve) => (finish = resolve)),
    );
    const { onSaved } = renderForm();
    type(/^Cantidad/, '1');
    type('Precio por unidad', '1');

    const form = screen.getByRole('button', { name: 'Guardar operación' }).closest('form')!;
    await act(async () => {
      fireEvent.submit(form);
      fireEvent.submit(form);
      fireEvent.submit(form);
    });

    expect(api.createTransaction).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole<HTMLButtonElement>('button', { name: 'Guardando…' });
    expect(busy.disabled).toBe(true);
    expect(form.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancelar' }).disabled).toBe(true);
    expect(field(/^Cantidad/).disabled).toBe(true);

    await act(async () => finish(makeTransaction({ id: 5 })));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it('avisa de que hay un envío en curso (para bloquear el cierre del diálogo)', async () => {
    let finish: (value: PortfolioTransaction) => void = () => {};
    api.createTransaction.mockImplementation(
      () => new Promise<PortfolioTransaction>((resolve) => (finish = resolve)),
    );
    const onBusyChange = vi.fn();
    renderForm({ onBusyChange });
    type(/^Cantidad/, '1');
    type('Precio por unidad', '1');
    await submitAndWait();

    expect(onBusyChange).toHaveBeenLastCalledWith(true);
    await act(async () => finish(makeTransaction()));
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
  });
});

describe('TransactionForm: editar', () => {
  const existing = makeTransaction({
    id: 41,
    type: 'sell',
    quantity: '2.5000',
    price: '190.0000',
    fee: '1.5000',
    note: 'Vendí algo',
  });

  it('abre con lo que ya tenía la operación y guarda con PUT', async () => {
    api.updateTransaction.mockResolvedValue({ ...existing, quantity: '3' });
    const { onSaved } = renderForm({ transaction: existing, instrument: undefined });

    expect(screen.getByRole('radio', { name: 'Venta' })).toHaveProperty('checked', true);
    expect(field(/^Cantidad/).value).toBe('2.5');
    expect(field('Precio por unidad').value).toBe('190');
    expect(field(/^Comisión/).value).toBe('1.5');
    expect(field('Fecha').value).toBe('2026-11-03');
    expect((screen.getByLabelText(/^Nota/) as HTMLTextAreaElement).value).toBe('Vendí algo');

    type(/^Cantidad/, '3');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await act(async () => {});

    expect(api.createTransaction).not.toHaveBeenCalled();
    expect(api.updateTransaction).toHaveBeenCalledWith(41, {
      symbol: 'AAPL',
      type: 'sell',
      date: '2026-11-03',
      quantity: '3',
      price: '190',
      fee: '1.5',
      note: 'Vendí algo',
    });
    expect(onSaved).toHaveBeenCalled();
  });

  it('un 409 al editar se muestra igual', async () => {
    api.updateTransaction.mockRejectedValue(new ApiError(409, insufficientQuantityBody()));
    renderForm({ transaction: existing });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await act(async () => {});
    expect(screen.getByTestId('api-error').textContent).toContain('tenías 10');
  });
});
