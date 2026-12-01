'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { cx } from './cx';

export type FlashDirection = 'up' | 'down' | 'neutral';

export interface FlashOnChangeProps {
  /**
   * Valor vigilado: cada vez que cambia hay un destello. Si es un número, el color sale de
   * compararlo con el anterior (verde si sube, rojo si baja); con otro tipo de valor el destello
   * es neutro.
   */
  value: number | string | null | undefined;
  /** Fuerza el color del destello (por ejemplo, para que el % parpadee según el precio). */
  direction?: FlashDirection;
  /** Duración del destello en milisegundos (por defecto 700). */
  duration?: number;
  className?: string;
  children: ReactNode;
}

/** Color del destello: el token del tema mezclado con transparente para que se vea bien en claro y oscuro. */
const FLASH_COLORS: Record<FlashDirection, string> = {
  up: 'color-mix(in srgb, var(--positive) 30%, transparent)',
  down: 'color-mix(in srgb, var(--negative) 30%, transparent)',
  neutral: 'color-mix(in srgb, var(--accent) 22%, transparent)',
};

function directionOf(previous: unknown, next: unknown): FlashDirection {
  if (typeof previous !== 'number' || typeof next !== 'number') return 'neutral';
  if (next > previous) return 'up';
  if (next < previous) return 'down';
  return 'neutral';
}

const prefersReducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Destello breve de fondo verde o rojo cuando cambia un valor, como en los portales financieros.
 * Anima con la Web Animations API (no necesita CSS global) y no hace nada si el usuario prefiere
 * menos movimiento. El primer valor no destella; envuelve solo el texto que cambia.
 */
export function FlashOnChange({
  value,
  direction,
  duration = 700,
  className,
  children,
}: FlashOnChangeProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(value);

  useEffect(() => {
    const before = previous.current;
    previous.current = value;
    const element = ref.current;
    if (Object.is(before, value) || !element || typeof element.animate !== 'function') return;
    if (prefersReducedMotion()) return;

    const animation = element.animate(
      [
        { backgroundColor: FLASH_COLORS[direction ?? directionOf(before, value)] },
        { backgroundColor: 'transparent' },
      ],
      { duration, easing: 'ease-out' },
    );
    return () => animation.cancel();
  }, [value, direction, duration]);

  return (
    <span ref={ref} className={cx('inline-block rounded-sm', className)}>
      {children}
    </span>
  );
}
