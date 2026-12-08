export interface NavItem {
  label: string;
  href: string;
}

/** Secciones principales del sitio, en el orden en que se muestran en la cabecera. */
export const NAV_ITEMS: readonly NavItem[] = [
  { label: 'Mercados', href: '/' },
  { label: 'Acciones', href: '/acciones' },
  { label: 'Screener', href: '/screener' },
  { label: 'Calendario', href: '/calendario' },
  { label: 'Noticias', href: '/noticias' },
  { label: 'Portafolio', href: '/portafolio' },
  { label: 'Alertas', href: '/alertas' },
];

/** Indica si `href` es la sección activa para la ruta actual (incluye sus subrutas). */
export function isActivePath(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}
