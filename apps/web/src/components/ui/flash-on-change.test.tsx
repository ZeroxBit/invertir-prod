// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FlashOnChange } from './flash-on-change';

type AnimateArgs = [Keyframe[], KeyframeAnimationOptions];

const animate = vi.fn<(...args: AnimateArgs) => { cancel: () => void }>();

function stubReducedMotion(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
  }));
}

/** Color inicial del destello de la última animación. */
function lastFlashColor(): string {
  const keyframes = animate.mock.calls.at(-1)?.[0] ?? [];
  return String(keyframes[0]?.backgroundColor);
}

beforeEach(() => {
  animate.mockReset();
  animate.mockReturnValue({ cancel: () => {} });
  Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true });
  stubReducedMotion(false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
});

describe('FlashOnChange', () => {
  it('muestra su contenido', () => {
    const { container } = render(<FlashOnChange value={10}>10.00</FlashOnChange>);

    expect(container.textContent).toBe('10.00');
  });

  it('no destella con el primer valor', () => {
    render(<FlashOnChange value={10}>10</FlashOnChange>);

    expect(animate).not.toHaveBeenCalled();
  });

  it('destella en verde cuando el valor sube', () => {
    const { rerender } = render(<FlashOnChange value={10}>10</FlashOnChange>);

    rerender(<FlashOnChange value={11}>11</FlashOnChange>);

    expect(animate).toHaveBeenCalledTimes(1);
    expect(lastFlashColor()).toContain('--positive');
    expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: 700 });
  });

  it('destella en rojo cuando el valor baja', () => {
    const { rerender } = render(<FlashOnChange value={10}>10</FlashOnChange>);

    rerender(<FlashOnChange value={9}>9</FlashOnChange>);

    expect(lastFlashColor()).toContain('--negative');
  });

  it('destella en neutro si el valor no es un número', () => {
    const { rerender } = render(<FlashOnChange value="abierto">a</FlashOnChange>);

    rerender(<FlashOnChange value="cerrado">c</FlashOnChange>);

    expect(lastFlashColor()).toContain('--accent');
  });

  it('permite forzar la dirección y la duración', () => {
    const { rerender } = render(
      <FlashOnChange value={1} direction="up" duration={300}>
        x
      </FlashOnChange>,
    );

    rerender(
      <FlashOnChange value={0} direction="up" duration={300}>
        x
      </FlashOnChange>,
    );

    expect(lastFlashColor()).toContain('--positive');
    expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: 300 });
  });

  it('no destella si el valor no cambia', () => {
    const { rerender } = render(<FlashOnChange value={10}>10</FlashOnChange>);

    rerender(<FlashOnChange value={10}>10.00</FlashOnChange>);

    expect(animate).not.toHaveBeenCalled();
  });

  it('respeta prefers-reduced-motion: no anima', () => {
    stubReducedMotion(true);
    const { rerender } = render(<FlashOnChange value={10}>10</FlashOnChange>);

    rerender(<FlashOnChange value={12}>12</FlashOnChange>);

    expect(animate).not.toHaveBeenCalled();
  });
});
