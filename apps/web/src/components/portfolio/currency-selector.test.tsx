// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CurrencySelector } from './currency-selector';

afterEach(cleanup);

describe('CurrencySelector', () => {
  it('ofrece USD y MXN como botones de radio con la divisa elegida marcada', () => {
    render(<CurrencySelector value="USD" onChange={() => {}} />);
    expect(screen.getByRole('group', { name: 'Divisa de los totales' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'USD' })).toHaveProperty('checked', true);
    expect(screen.getByRole('radio', { name: 'MXN' })).toHaveProperty('checked', false);
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });

  it('avisa de la divisa que se elige', () => {
    const onChange = vi.fn();
    render(<CurrencySelector value="USD" onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'MXN' }));
    expect(onChange).toHaveBeenCalledWith('MXN');
  });

  it('sin divisa leída todavía no marca ninguna', () => {
    render(<CurrencySelector value={null} onChange={() => {}} />);
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).toHaveProperty('checked', false);
    }
  });

  it('desactivado, no deja elegir', () => {
    render(<CurrencySelector value="USD" onChange={() => {}} disabled />);
    for (const radio of screen.getAllByRole('radio')) {
      expect((radio as HTMLInputElement).matches(':disabled')).toBe(true);
    }
  });
});
