import type {
  FinnhubNewsArticle,
  FinnhubNewsCategory,
  FinnhubNewsRange,
} from '@invertir/fundamentals';

/**
 * Lo que el worker usa de `FinnhubClient` para las noticias. El cliente real lo cumple (es el mismo
 * que usan los fundamentales: una sola instancia por proceso); los tests pasan uno falso.
 */
export interface NewsSource {
  /** Noticias generales de una categoría, ya limpias. */
  getMarketNews(category: FinnhubNewsCategory): Promise<FinnhubNewsArticle[]>;
  /** Noticias de una empresa entre dos días UTC, ya limpias (como mucho unas 250). */
  getCompanyNews(symbol: string, range: FinnhubNewsRange): Promise<FinnhubNewsArticle[]>;
}
