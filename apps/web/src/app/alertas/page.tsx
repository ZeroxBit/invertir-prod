import type { Metadata } from 'next';
import { AlertsView } from '@/components/alerts/alerts-view';

export const metadata: Metadata = {
  title: 'Alertas',
  description:
    'Alertas de precio, cambio del día, RSI y medias móviles, con avisos en vivo y notificaciones del navegador.',
};

/** Alertas del usuario y su historial de avisos. Los datos se piden desde el navegador. */
export default function AlertasPage() {
  return <AlertsView />;
}
