interface ComingSoonProps {
  title: string;
  description?: string;
}

/** Contenido provisional de las secciones que aún no están construidas. */
export function ComingSoon({
  title,
  description = 'Estamos trabajando en esta sección. Pronto estará disponible.',
}: ComingSoonProps) {
  return (
    <section className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6">
      <span className="inline-flex items-center rounded-full border bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        Próximamente
      </span>
      <h1 className="mt-4 text-3xl font-bold tracking-tight">{title}</h1>
      <p className="mt-2 max-w-2xl text-muted-foreground">{description}</p>
    </section>
  );
}
