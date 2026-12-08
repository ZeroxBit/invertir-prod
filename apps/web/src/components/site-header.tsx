'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { NAV_ITEMS, isActivePath } from '@/lib/navigation';
import { CloseIcon, MenuIcon } from './icons';
import { SearchBox, SearchIcon } from './search';
import { ThemeToggle } from './theme-toggle';

const MOBILE_MENU_ID = 'menu-movil';
const SEARCH_PANEL_ID = 'panel-busqueda';

function NavLinks({
  pathname,
  variant,
  onNavigate,
}: {
  pathname: string;
  variant: 'desktop' | 'mobile';
  onNavigate?: () => void;
}) {
  const base =
    'rounded-md font-medium transition-colors aria-[current=page]:bg-accent/10 aria-[current=page]:text-accent';
  const idle = 'text-muted-foreground hover:bg-surface-muted hover:text-foreground';
  // Entre 768 y 1023 px la cabecera también lleva el botón de búsqueda: enlaces algo más juntos.
  const size =
    variant === 'desktop' ? 'px-2 py-1.5 text-sm lg:px-3' : 'block px-3 py-2.5 text-base';

  return (
    <ul className={variant === 'desktop' ? 'flex items-center gap-1' : 'flex flex-col gap-1'}>
      {NAV_ITEMS.map((item) => {
        const active = isActivePath(pathname, item.href);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={active ? 'page' : undefined}
              onClick={onNavigate}
              className={`${base} ${size} ${active ? '' : idle}`}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export interface SiteHeaderProps {
  /**
   * Insignia que va junto al logotipo (por ejemplo, "Precios simulados"). En el móvil queda
   * debajo del logotipo para no quitarle sitio a los botones.
   */
  marketBadge?: ReactNode;
}

export function SiteHeader({ marketBadge }: SiteHeaderProps = {}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [lastPathname, setLastPathname] = useState(pathname);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);

  // Cierra el menú y el panel de búsqueda móviles al cambiar de ruta (también con atrás/adelante).
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setOpen(false);
    setSearchOpen(false);
  }

  function openSearch() {
    setOpen(false);
    setSearchOpen(true);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape') return;
    // El buscador consume el Escape que cierra su lista o limpia el campo; si llega hasta aquí,
    // cierra el panel o el menú y devuelve el foco a su botón.
    if (searchOpen) {
      setSearchOpen(false);
      searchButtonRef.current?.focus();
    } else if (open) {
      setOpen(false);
      menuButtonRef.current?.focus();
    }
  }

  return (
    <header onKeyDown={handleKeyDown} className="sticky top-0 z-40 border-b bg-surface">
      <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-4 px-4 sm:px-6">
        <div className="flex min-w-0 shrink-0 flex-col items-start gap-0.5 md:flex-row md:items-center md:gap-3">
          <Link
            href="/"
            className="rounded-md text-lg leading-6 font-bold tracking-tight text-foreground"
            aria-label="Invertir Pro, ir a la portada"
          >
            Invertir <span className="text-accent">Pro</span>
          </Link>
          {marketBadge}
        </div>

        <nav aria-label="Principal" className="hidden md:block">
          <NavLinks pathname={pathname} variant="desktop" />
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {/* Con menos de 1024 px no cabe junto a la navegación: ahí es un botón con panel. */}
          <div className="hidden lg:block">
            <SearchBox variant="header" onShortcutBlocked={openSearch} />
          </div>
          <button
            ref={searchButtonRef}
            type="button"
            aria-label="Buscar"
            aria-expanded={searchOpen}
            aria-controls={searchOpen ? SEARCH_PANEL_ID : undefined}
            onClick={() => {
              setOpen(false);
              setSearchOpen((value) => !value);
            }}
            className="inline-flex size-9 cursor-pointer items-center justify-center rounded-md border text-foreground hover:bg-surface-muted lg:hidden"
          >
            <SearchIcon />
          </button>
          <ThemeToggle />
          <button
            ref={menuButtonRef}
            type="button"
            aria-label="Menú de navegación"
            aria-expanded={open}
            aria-controls={MOBILE_MENU_ID}
            onClick={() => {
              setSearchOpen(false);
              setOpen((value) => !value);
            }}
            className="inline-flex size-9 cursor-pointer items-center justify-center rounded-md border text-foreground hover:bg-surface-muted md:hidden"
          >
            {open ? <CloseIcon /> : <MenuIcon />}
          </button>
        </div>
      </div>

      <nav
        id={MOBILE_MENU_ID}
        aria-label="Principal"
        hidden={!open}
        className="absolute inset-x-0 top-full border-b bg-surface px-4 py-2 shadow-sm md:hidden"
      >
        <NavLinks pathname={pathname} variant="mobile" onNavigate={() => setOpen(false)} />
      </nav>

      {searchOpen ? (
        <div
          id={SEARCH_PANEL_ID}
          className="absolute inset-x-0 top-full border-b bg-surface px-4 py-3 shadow-sm sm:px-6 lg:hidden"
        >
          <SearchBox
            variant="panel"
            autoFocus
            shortcuts={false}
            onNavigate={() => setSearchOpen(false)}
          />
        </div>
      ) : null}
    </header>
  );
}
