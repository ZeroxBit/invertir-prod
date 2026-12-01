// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InstrumentError from './error';

afterEach(cleanup);

describe('InstrumentError', () => {
  it('explica el problema y reintenta con retry', () => {
    const retry = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('API caída');
    render(<InstrumentError error={failure} retry={retry} />);

    expect(screen.getByRole('heading', { name: 'No se pudo cargar el instrumento' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(retry).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(failure);
    log.mockRestore();
  });
});
