import type { ReactNode } from 'react';

/** Encabezado de una pestaña de fundamentales: título (h2) y una frase de apoyo. */
export function SectionHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="space-y-1">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
    </header>
  );
}
