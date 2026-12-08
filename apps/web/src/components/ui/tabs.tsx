'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { isActivePath } from '@/lib/navigation';
import { cx } from './cx';

export interface TabItem {
  /** Ruta de la pestaña. */
  href: string;
  label: string;
  /**
   * Solo está activa con esa ruta exacta. Imprescindible en la pestaña base (el resumen
   * `/instrumento/AAPL`), que si no se marcaría también en `/instrumento/AAPL/grafico`.
   */
  exact?: boolean;
}

export interface TabsProps {
  items: readonly TabItem[];
  /** Nombre de la navegación para lectores de pantalla (por ejemplo, "Secciones de AAPL"). */
  'aria-label': string;
  /**
   * Ruta activa. Por defecto se toma de la URL actual; pásala si quieres decidirla tú (por ejemplo,
   * en tests o con rutas que no coinciden con la pestaña).
   */
  activeHref?: string;
  className?: string;
}

/**
 * Pestañas que son rutas: cada una es un enlace (`next/link`) y la activa lleva
 * `aria-current="page"`. No cambian de contenido por sí solas; navegan a otra página.
 */
export function Tabs({ items, activeHref, className, 'aria-label': ariaLabel }: TabsProps) {
  const pathname = usePathname();
  const current = activeHref ?? pathname ?? '';
  const navRef = useRef<HTMLElement>(null);

  // Si las pestañas no caben (móvil), la activa se centra en el área visible. Se mueve el scroll de
  // la propia lista (no de la página).
  useEffect(() => {
    const nav = navRef.current;
    const link = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !link) return;
    nav.scrollLeft = Math.max(0, link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2);
  }, [current]);

  return (
    // `overflow-x-auto` obliga a que el eje vertical también recorte (`overflow-y` deja de ser
    // `visible`): el `-mb-px` de la pestaña activa se salía 1 px del borde y aparecía una barra
    // vertical. Por eso el borde inferior va en la lista (la pestaña lo tapa dentro de ella) y el
    // eje vertical queda recortado de forma explícita. Solo se desplaza en horizontal, sin barra.
    <nav
      ref={navRef}
      aria-label={ariaLabel}
      className={cx(
        'relative overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className,
      )}
    >
      <ul className="flex min-w-max gap-1 border-b">
        {items.map((item) => {
          const active = item.exact ? current === item.href : isActivePath(current, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  '-mb-px inline-flex border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors',
                  active
                    ? 'border-accent text-foreground'
                    : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
