const UPCOMING = [
  {
    title: 'Portada de mercados',
    description: 'Índices, divisas, materias primas y las mayores alzas y bajas del día.',
  },
  {
    title: 'Gráficos',
    description: 'Gráficos interactivos de velas con indicadores y varias temporalidades.',
  },
  {
    title: 'Análisis técnico',
    description: 'Resumen de señales, medias móviles, osciladores y puntos pivote.',
  },
  {
    title: 'Screener',
    description: 'Filtra acciones de EE.UU. por capitalización, valoración, sector y más.',
  },
] as const;

export default function HomePage() {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Invertir Pro</h1>
      <p className="mt-2 text-lg text-muted-foreground">
        Cotizaciones, gráficos y análisis de acciones de EE.UU.
      </p>

      <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {UPCOMING.map((item) => (
          <li key={item.title}>
            <article className="flex h-full flex-col gap-3 rounded-lg border bg-surface p-4">
              <span className="inline-flex w-fit items-center rounded-full border bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                Próximamente
              </span>
              <h2 className="text-base font-semibold">{item.title}</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">{item.description}</p>
            </article>
          </li>
        ))}
      </ul>
    </div>
  );
}
