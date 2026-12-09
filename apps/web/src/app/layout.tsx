import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Inter } from 'next/font/google';
import { FavoritesNotice } from '@/components/favorites/favorites-notice';
import { MarketDataBadge } from '@/components/market-data-badge';
import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';
import { ThemeProvider } from '@/components/theme-provider';
import { NotificationsProvider } from '@/lib/alerts/provider';
import { FavoritesProvider } from '@/lib/favorites';
import { SITE_NAME, TITLE_TEMPLATE } from '@/lib/site';
import { WorkerStatusProvider } from '@/lib/worker-status';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: SITE_NAME,
    template: TITLE_TEMPLATE,
  },
  description:
    'Cotizaciones, gráficos y análisis de acciones de EE.UU. en español: mercados, filtro de acciones, calendario y noticias.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // `suppressHydrationWarning`: next-themes añade la clase del tema a <html> antes de hidratar.
    <html lang="es-MX" suppressHydrationWarning className={inter.variable}>
      <body className="flex min-h-dvh flex-col bg-background font-sans text-foreground antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <a
            href="#contenido"
            className="sr-only rounded-md bg-accent px-3 py-2 text-sm font-medium text-accent-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
          >
            Saltar al contenido
          </a>
          <WorkerStatusProvider>
            <FavoritesProvider>
              <NotificationsProvider>
                <SiteHeader
                  marketBadge={
                    <Suspense fallback={null}>
                      <MarketDataBadge />
                    </Suspense>
                  }
                />
                <main id="contenido" className="flex-1">
                  {children}
                </main>
                <SiteFooter />
                <FavoritesNotice />
              </NotificationsProvider>
            </FavoritesProvider>
          </WorkerStatusProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
