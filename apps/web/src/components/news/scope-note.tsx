import type { InstrumentNewsScope, NewsFeedCategory } from '@invertir/shared';
import Link from 'next/link';
import { Card } from '@/components/ui';
import { CATEGORY_TOPICS } from '@/lib/news/categories';
import { instrumentHref } from '@/lib/links';

/** De qué son las noticias de unas categorías, en una frase ("noticias de …"). */
export function describeCategories(categories: readonly NewsFeedCategory[]): string {
  const has = (category: NewsFeedCategory) => categories.includes(category);
  if (categories.length === 1 && has('crypto')) return 'criptomonedas en general';
  if (categories.length === 1 && has('general')) return 'actualidad general';
  if (categories.length === 2 && has('forex') && has('general')) {
    return 'divisas y de actualidad general';
  }
  return new Intl.ListFormat('es-MX', { style: 'long', type: 'conjunction' }).format(
    categories.map((category) => CATEGORY_TOPICS[category]),
  );
}

/**
 * Una línea sobre la lista de noticias de la ficha que dice de qué son, según `scope`:
 *
 * - `company`: las del propio valor; avisa de que algunas solo lo mencionan.
 * - `similar`: no hay noticias gratuitas de este ETF irlandés y se ven las de un ETF de EE.UU. (con
 *   enlace a su ficha) que sigue el mismo índice u otro parecido.
 * - `categories`: noticias generales (cripto, divisas, actualidad general), no solo del instrumento.
 */
export function ScopeNote({ symbol, scope }: { symbol: string; scope: InstrumentNewsScope }) {
  if (scope.kind === 'company') {
    return (
      <p className="text-sm text-muted-foreground">
        Algunas noticias solo mencionan a {symbol}, sin ser su tema principal.
      </p>
    );
  }

  if (scope.kind === 'similar') {
    return (
      <Card role="note" padding="sm" className="text-sm">
        No hay noticias gratuitas de {symbol}. Estas son las de{' '}
        <Link
          href={instrumentHref(scope.symbol)}
          className="font-medium text-accent hover:underline"
        >
          {scope.symbol}
        </Link>
        , un ETF de EE.UU. que sigue {scope.sameIndex ? 'el mismo índice' : 'un índice parecido'}.
      </Card>
    );
  }

  return (
    <Card role="note" padding="sm" className="text-sm">
      Estas son noticias de {describeCategories(scope.categories)}, no solo de {symbol}.
    </Card>
  );
}
