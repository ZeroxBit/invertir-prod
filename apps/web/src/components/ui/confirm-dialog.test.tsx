// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './confirm-dialog';

beforeEach(() => {
  // jsdom no calcula el layout: todo se considera visible para que el foco pueda moverse.
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.style.overflow = '';
});

function renderDialog(props: Partial<React.ComponentProps<typeof ConfirmDialog>> = {}) {
  const onClose = vi.fn();
  const onConfirm = vi.fn(async () => {});
  const view = render(
    <ConfirmDialog
      open
      onClose={onClose}
      title="¿Borrar esto?"
      description="Se borrará la cosa."
      confirmLabel="Borrar cosa"
      onConfirm={onConfirm}
      describeError={(failure) => (failure instanceof Error ? failure.message : 'Falló')}
      {...props}
    >
      No se puede deshacer.
    </ConfirmDialog>,
  );
  return { ...view, onClose, onConfirm };
}

const confirmButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Borrar cosa' });

describe('ConfirmDialog', () => {
  it('pregunta, explica y ofrece cancelar o confirmar', () => {
    renderDialog();

    const dialog = screen.getByRole('dialog', { name: '¿Borrar esto?' });
    expect(dialog.textContent).toContain('Se borrará la cosa.');
    expect(dialog.textContent).toContain('No se puede deshacer.');
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy();
    expect(confirmButton()).toBeTruthy();
  });

  it('cerrado no pinta nada', () => {
    renderDialog({ open: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Cancelar cierra sin ejecutar la acción', () => {
    const { onClose, onConfirm } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('confirmar ejecuta la acción una vez y no cierra por su cuenta', async () => {
    const { onClose, onConfirm } = renderDialog();

    await act(async () => {
      fireEvent.click(confirmButton());
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('con clics repetidos la acción se ejecuta una sola vez y el diálogo no se puede cerrar', async () => {
    let finish: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { onClose } = renderDialog({ onConfirm });

    await act(async () => {
      fireEvent.click(confirmButton());
      fireEvent.click(confirmButton());
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole<HTMLButtonElement>('button', { name: 'Borrando…' });
    expect(busy.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancelar' }).disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finish());

    expect(confirmButton().disabled).toBe(false);
  });

  it('el texto del botón en curso se puede cambiar', async () => {
    const onConfirm = vi.fn(() => new Promise<void>(() => {}));
    renderDialog({ onConfirm, busyLabel: 'Quitando…' });

    await act(async () => {
      fireEvent.click(confirmButton());
    });

    expect(screen.getByRole('button', { name: 'Quitando…' })).toBeTruthy();
  });

  it('si la acción falla, enseña el motivo, sigue abierto y permite reintentar', async () => {
    const onConfirm = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('Sin conexión'))
      .mockResolvedValueOnce(undefined);
    const { onClose } = renderDialog({ onConfirm });

    await act(async () => {
      fireEvent.click(confirmButton());
    });

    expect(screen.getByRole('alert').textContent).toBe('Sin conexión');
    expect(onClose).not.toHaveBeenCalled();
    expect(confirmButton().disabled).toBe(false);

    await act(async () => {
      fireEvent.click(confirmButton());
    });

    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('un error de un intento anterior no sale al abrirlo otra vez', async () => {
    const onConfirm = vi.fn(async () => {
      throw new Error('Sin conexión');
    });
    const props = {
      onClose: () => {},
      title: '¿Borrar esto?',
      confirmLabel: 'Borrar cosa',
      onConfirm,
      describeError: () => 'Sin conexión',
    };
    const { rerender } = render(<ConfirmDialog open {...props} />);
    await act(async () => {
      fireEvent.click(confirmButton());
    });
    expect(screen.getByRole('alert')).toBeTruthy();

    rerender(<ConfirmDialog open={false} {...props} />);
    rerender(<ConfirmDialog open {...props} />);

    expect(screen.queryByRole('alert')).toBeNull();
  });
});
