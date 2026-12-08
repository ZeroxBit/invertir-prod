// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './modal';

beforeEach(() => {
  // jsdom no calcula el layout: todo se considera visible para que el foco pueda moverse.
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.style.overflow = '';
});

function renderModal(props: Partial<React.ComponentProps<typeof Modal>> = {}) {
  const onClose = vi.fn();
  const view = render(
    <>
      <button>Abrir</button>
      <Modal open onClose={onClose} title="Añadir operación" description="Ayuda" {...props}>
        <input aria-label="Primero" />
        <button>Último</button>
      </Modal>
    </>,
  );
  return { ...view, onClose };
}

describe('Modal', () => {
  it('es un diálogo modal con nombre y descripción accesibles', () => {
    renderModal();
    const dialog = screen.getByRole('dialog', { name: 'Añadir operación' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-describedby')).not.toBeNull();
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Ayuda',
    );
  });

  it('cerrado no pinta nada', () => {
    render(
      <Modal open={false} onClose={() => {}} title="X">
        <p>hola</p>
      </Modal>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('al abrir enfoca el primer campo (no el botón de cerrar) y bloquea el desplazamiento del fondo', () => {
    renderModal();
    expect(document.activeElement).toBe(screen.getByLabelText('Primero'));
    expect(document.body.style.overflow).toBe('hidden');
  });

  it('Escape, la X y el clic fuera lo cierran', () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(screen.getByTestId('modal-overlay'));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('un clic dentro del diálogo no lo cierra', () => {
    const { onClose } = renderModal();
    fireEvent.mouseDown(screen.getByLabelText('Primero'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('bloqueado (guardando) no se cierra de ninguna forma', () => {
    const { onClose } = renderModal({ locked: true });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.mouseDown(screen.getByTestId('modal-overlay'));
    expect((screen.getByRole('button', { name: 'Cerrar' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('el foco da la vuelta con Tab y Mayús+Tab', () => {
    renderModal();
    const dialog = screen.getByRole('dialog');
    const last = screen.getByRole('button', { name: 'Último' });
    const close = screen.getByRole('button', { name: 'Cerrar' });

    last.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(close);

    close.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('al cerrar devuelve el foco a quien lo abrió y suelta el desplazamiento', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { rerender } = render(
      <Modal open onClose={() => {}} title="X">
        <input aria-label="Dentro" />
      </Modal>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Dentro'));

    rerender(
      <Modal open={false} onClose={() => {}} title="X">
        <input aria-label="Dentro" />
      </Modal>,
    );
    expect(document.activeElement).toBe(opener);
    expect(document.body.style.overflow).toBe('');
    opener.remove();
  });
});
