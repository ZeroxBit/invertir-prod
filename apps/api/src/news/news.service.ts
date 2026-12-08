import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  NEWS_DEFAULT_LIMIT,
  NEWS_FEED_CATEGORIES,
  newsScopeFor,
  type InstrumentNewsResponse,
  type InstrumentNewsScope,
  type InstrumentType,
  type NewsFeedCategory,
  type NewsItem,
  type NewsLoadState,
  type NewsResponse,
} from '@invertir/shared';

import { isDatabaseUnavailable } from '../common/all-exceptions.filter';
import { CLOCK, type Clock } from '../common/clock';
import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { InstrumentsRepository } from '../instruments/instruments.repository';
import type { InstrumentNewsQueryDto, NewsQueryDto } from './dto/news-query.dto';
import { decodeNewsCursor, encodeNewsCursor } from './news-cursor';
import { decideNewsRequest } from './news-request-policy';
import { summarizeFeedState, summarizeStatusState } from './news-state';
import { toNewsItem } from './news.mapper';
import { NewsRedisService } from './news-redis.service';
import { NewsRepository } from './news.repository';
import type { NewsArticleRecord, NewsFeedRow, NewsPosition, NewsStatusRow } from './news.types';

/** Mensaje del 400 con un cursor que no es uno de los que da la API. */
export const INVALID_CURSOR_ERROR = 'cursor no es válido: usa el nextCursor de la página anterior';

/** Cada cuánto como mucho se avisa de que no se pudo registrar una solicitud. */
const WARN_INTERVAL_MS = 30_000;

/** Una página de noticias ya convertida, con el cursor de la siguiente. */
interface Page {
  items: NewsItem[];
  nextCursor: string | null;
}

/** Qué ámbito tiene una ficha y de qué instrumento se descargan sus noticias (si las tiene propias). */
interface ResolvedScope {
  scope: InstrumentNewsScope;
  /** Instrumento cuyas noticias se enlazan (`news_instruments`); `null` en el ámbito `categories`. */
  source: { id: number; symbol: string } | null;
}

@Injectable()
export class NewsService {
  private readonly logger = new Logger('Noticias');
  private readonly warnRequest = throttle((error: unknown) => {
    this.logger.warn(
      `No se pudo registrar la solicitud de noticias (se sirven las que hay): ${describeError(error)}`,
    );
  }, WARN_INTERVAL_MS);

  constructor(
    private readonly repository: NewsRepository,
    private readonly instruments: InstrumentsRepository,
    private readonly redis: NewsRedisService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /**
   * Una página de noticias generales, de la más reciente a la más antigua: las de la categoría
   * pedida o, sin ella, las cuatro generales (nunca las de empresa). NUNCA pide nada al worker.
   *
   * @throws {BadRequestException} Si el cursor no es uno de los que da la API.
   */
  async list(query: NewsQueryDto): Promise<NewsResponse> {
    const categories = query.category === undefined ? [...NEWS_FEED_CATEGORIES] : [query.category];
    const limit = query.limit ?? NEWS_DEFAULT_LIMIT;
    const position = positionOf(query.cursor);

    const [records, feeds] = await Promise.all([
      this.repository.findByCategories(categories, position, limit + 1),
      this.repository.findFeeds(categories),
    ]);
    return { ...toPage(records, limit), state: feedState(categories, feeds) };
  }

  /**
   * Una página de las noticias de la ficha de un instrumento (ver `newsScopeFor`). En la primera
   * página (sin cursor) de las noticias de un valor (`company` y `similar`), si hace falta
   * (`decideNewsRequest`), registra la solicitud en `news_status` y avisa al worker; la respuesta
   * refleja lo que acaba de pasar.
   *
   * @throws {NotFoundException} Si el instrumento no existe.
   * @throws {BadRequestException} Si el cursor no es uno de los que da la API.
   */
  async listForInstrument(
    symbol: string,
    query: InstrumentNewsQueryDto,
  ): Promise<InstrumentNewsResponse> {
    const limit = query.limit ?? NEWS_DEFAULT_LIMIT;
    const position = positionOf(query.cursor);

    const instrument = await this.instruments.findBySymbol(symbol);
    if (instrument === null) throw new NotFoundException(`No existe el instrumento ${symbol}`);
    const { scope, source } = await this.resolveScope(instrument);

    if (source === null) {
      const categories = scope.kind === 'categories' ? scope.categories : [];
      const [records, feeds] = await Promise.all([
        this.repository.findByCategories(categories, position, limit + 1),
        this.repository.findFeeds(categories),
      ]);
      return {
        symbol: instrument.symbol,
        scope,
        ...toPage(records, limit),
        state: feedState(categories, feeds),
      };
    }

    const now = this.now();
    // Solo la primera página dispara la carga: pasar de página no la pide ni la repite.
    const status =
      position === undefined
        ? await this.requestIfNeeded(source, now)
        : await this.repository.findStatus(source.id);
    const records = await this.repository.findByInstrument(source.id, position, limit + 1);
    return {
      symbol: instrument.symbol,
      scope,
      ...toPage(records, limit),
      state: summarizeStatusState(status, now),
    };
  }

  /**
   * El ámbito de la ficha y el instrumento del que salen sus noticias. Si el ETF de EE.UU. parecido
   * (`similar`) no está en el catálogo no hay dónde enlazar sus noticias: se ven las generales.
   */
  private async resolveScope(instrument: {
    id: number;
    symbol: string;
    type: InstrumentType;
  }): Promise<ResolvedScope> {
    const scope = newsScopeFor(instrument);
    if (scope.kind === 'categories') return { scope, source: null };
    if (scope.symbol === instrument.symbol) {
      return { scope, source: { id: instrument.id, symbol: scope.symbol } };
    }
    const similar = await this.instruments.findBySymbol(scope.symbol);
    if (similar === null) {
      return { scope: { kind: 'categories', categories: ['general'] }, source: null };
    }
    return { scope, source: { id: similar.id, symbol: similar.symbol } };
  }

  /**
   * Lee el estado de la descarga de un valor y, si la política lo pide, registra la solicitud y
   * avisa al worker. Devuelve la fila ya actualizada. Un fallo al registrar la solicitud no impide
   * servir las noticias guardadas (se anota en el log); una base de datos caída sí (503).
   */
  private async requestIfNeeded(
    source: { id: number; symbol: string },
    now: Date,
  ): Promise<NewsStatusRow | null> {
    const observed = await this.repository.findStatus(source.id);
    if (!decideNewsRequest(observed, now)) return observed;

    try {
      if (await this.repository.recordRequest(source.id, observed, now)) {
        await this.redis.publishRequest({ symbol: source.symbol, at: now.toISOString() });
      }
    } catch (error) {
      if (isDatabaseUnavailable(error)) throw error;
      this.warnRequest(error);
      return observed;
    }
    // La fila ya refleja la solicitud: la de esta petición o la de otra que se adelantó.
    return this.repository.findStatus(source.id);
  }
}

/** La posición de un cursor, o `undefined` si no hay. @throws {BadRequestException} Si no es válido. */
function positionOf(cursor: string | undefined): NewsPosition | undefined {
  if (cursor === undefined) return undefined;
  const position = decodeNewsCursor(cursor);
  if (position === null) throw new BadRequestException(INVALID_CURSOR_ERROR);
  return position;
}

/** La página a devolver a partir de `limit + 1` registros: el último solo indica que hay más. */
function toPage(records: readonly NewsArticleRecord[], limit: number): Page {
  const page = records.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toNewsItem),
    nextCursor: records.length > limit && last !== undefined ? encodeNewsCursor(last) : null,
  };
}

/** El estado de las categorías pedidas, con sus filas en el orden en que se pidieron. */
function feedState(
  categories: readonly NewsFeedCategory[],
  feeds: readonly NewsFeedRow[],
): NewsLoadState {
  const order = (category: string) => categories.indexOf(category as NewsFeedCategory);
  return summarizeFeedState([...feeds].sort((a, b) => order(a.category) - order(b.category)));
}
