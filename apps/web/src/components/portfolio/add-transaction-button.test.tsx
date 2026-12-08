// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AddTransactionButton } from './add-transaction-button';
import { AAPL, BTC, EURUSD } from './test-fixtures';

afterEach(cleanup);

describe('AddTransactionButton', () => {
  it('abre el formulario con el instrumento ya elegido', () => {
    render(<AddTransactionButton instrument={AAPL} />);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Añadir al portafolio' }));

    const dialog = screen.getByRole('dialog', { name: 'Añadir operación' });
    expect(dialog).toBeTruthy();
    expect(screen.getByTestId('picked-instrument').textContent).toContain('AAPL');
    expect(screen.getByTestId('picked-instrument').textContent).toContain('Apple Inc.');
  });

  it('se puede cerrar y vuelve a abrir limpio', () => {
    render(<AddTransactionButton instrument={AAPL} />);
    fireEvent.click(screen.getByRole('button', { name: 'Añadir al portafolio' }));
    fireEvent.change(screen.getByLabelText(/^Cantidad/), { target: { value: '5' } });

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Añadir al portafolio' }));
    expect((screen.getByLabelText(/^Cantidad/) as HTMLInputElement).value).toBe('');
  });

  it('se ofrece para una cripto', () => {
    render(<AddTransactionButton instrument={BTC} />);
    expect(screen.getByRole('button', { name: 'Añadir al portafolio' })).toBeTruthy();
  });

  it('no se pinta para lo que no se puede tener en el portafolio (divisas)', () => {
    const { container } = render(<AddTransactionButton instrument={EURUSD} />);
    expect(container.textContent).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
