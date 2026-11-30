import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Página no encontrada' };

export default function NotFound() {
  return (
    <section className="mx-auto w-full max-w-7xl px-4 py-16 sm:px-6">
      <p className="tabular text-sm font-semibold text-accent">Error 404</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight">Página no encontrada</h1>
      <p className="mt-2 max-w-xl text-muted-foreground">
        La página que buscas no existe o cambió de dirección.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex items-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90"
      >
        Volver a la portada
      </Link>
    </section>
  );
}
