'use client';

import { useRealtimeStatus, type RealtimeStatus } from '@/lib/realtime';

const STATUS: Record<RealtimeStatus, { label: string; dot: string }> = {
  online: { label: 'En vivo', dot: 'bg-positive' },
  connecting: { label: 'Conectando…', dot: 'bg-muted-foreground motion-safe:animate-pulse' },
  offline: { label: 'Sin conexión en tiempo real', dot: 'bg-warning' },
};

/** Indicador discreto del estado de la conexión en tiempo real (punto de color y texto). */
export function LiveStatus() {
  const status = useRealtimeStatus();
  const { label, dot } = STATUS[status];

  return (
    <p role="status" className="flex items-center gap-1.5" data-status={status}>
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${dot}`} />
      <span>{label}</span>
    </p>
  );
}
