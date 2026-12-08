'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Ancho (en píxeles) de un elemento, que se actualiza al redimensionarlo. Antes de medir (y en el
 * servidor, o donde no hay `ResizeObserver`) vale `fallback`.
 */
export function useElementWidth<T extends HTMLElement>(
  fallback: number,
): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(fallback);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const next = Math.round(element.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
}
