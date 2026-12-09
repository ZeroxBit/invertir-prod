import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { parseScreenerParams, type ScreenerResponse, type ScreenerRow } from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { TtlCache } from '../common/ttl-cache';
import { InstrumentsRepository, STATS_PERIOD_DAYS } from '../instruments/instruments.repository';
import { MarketDataKindService } from '../market-data/market-data-kind.service';
import { MySymbolsService } from '../my-symbols/my-symbols.service';
import { distinctSorted, filterScreenerRows } from './screener-filter';
import { buildScreenerRow } from './screener-row';
import { isStale, latestQuotedAt } from './screener-stale';
import { ScreenerRepository } from './screener.repository';

/** Cuánto se guardan las filas calculadas del universo. */
export const SCREENER_CACHE_TTL_MS = 60_000;

const CACHE_KEY = 'universe';
const DAY_MS = 24 * 60 * 60 * 1000;

/** El universo ya calculado: lo que NO depende de la petición (ni de `mine`, ni del filtro, ni del orden). */
export interface UniverseSnapshot {
  /** Una fila por valor del universo, con `mine` a `false`. */
  rows: ScreenerRow[];
  exchanges: string[];
  industries: string[];
  /** El `quotedAt` más reciente del universo. */
  pricesAsOf: Date | null;
}

/**
 * Filtro de acciones. Calcula al pedir, por lotes (una consulta por tipo de dato), las filas de todo
 * el universo y las guarda {@link SCREENER_CACHE_TTL_MS} ms; «mis valores», el filtro y el orden se
 * aplican en cada petición. Solo lee la BD: no llama a los fundamentales (que pueden pedir cargas al
 * worker) ni publica nada en Redis.
 */
@Injectable()
export class ScreenerService {
  private readonly cache: TtlCache<UniverseSnapshot>;
  private pending: Promise<UniverseSnapshot> | null = null;

  constructor(
    private readonly repository: ScreenerRepository,
    private readonly instruments: InstrumentsRepository,
    private readonly marketDataKind: MarketDataKindService,
    private readonly mySymbols: MySymbolsService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {
    this.cache = new TtlCache({
      ttlMs: SCREENER_CACHE_TTL_MS,
      maxEntries: 1,
      now: () => this.now().getTime(),
    });
  }

  /**
   * Filas del filtro para los parámetros de la URL (la cadena de consulta CRUDA, para respetar los
   * parámetros repetidos).
   *
   * @throws {BadRequestException} Con los mensajes en español de `parseScreenerParams` si hay
   * parámetros inválidos.
   */
  async list(params: URLSearchParams): Promise<ScreenerResponse> {
    const { query, errors } = parseScreenerParams(params);
    if (errors.length > 0) throw new BadRequestException(errors);

    const [snapshot, mine] = await Promise.all([this.universe(), this.mySymbols.symbols()]);
    const rows = snapshot.rows.map((row) => ({ ...row, mine: mine.has(row.symbol) }));
    const outcome = filterScreenerRows(rows, query);
    return {
      rows: outcome.rows,
      truncated: outcome.truncated,
      universe: snapshot.rows.length,
      matched: outcome.matched,
      missingData: outcome.missingData,
      options: { exchanges: snapshot.exchanges, industries: snapshot.industries },
      pricesAsOf: snapshot.pricesAsOf === null ? null : snapshot.pricesAsOf.toISOString(),
    };
  }

  /** El universo calculado: de la caché, o calculándolo (las peticiones simultáneas comparten el cálculo). */
  private universe(): Promise<UniverseSnapshot> {
    const cached = this.cache.get(CACHE_KEY);
    if (cached !== undefined) return Promise.resolve(cached);
    this.pending ??= this.compute()
      .then((snapshot) => {
        this.cache.set(CACHE_KEY, snapshot);
        return snapshot;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  private async compute(): Promise<UniverseSnapshot> {
    const [records, marketDataKind] = await Promise.all([
      this.repository.loadUniverse(),
      // Con cotizaciones simuladas, los ratios no pueden usarlas (ver `readPrice`).
      this.marketDataKind.read(),
    ]);
    const since = new Date(this.now().getTime() - STATS_PERIOD_DAYS * DAY_MS);
    const stockIds = records.filter((record) => record.type === 'stock').map((record) => record.id);
    const [closes, statements, stats] = await Promise.all([
      this.repository.loadCloses(records),
      this.repository.loadStatements(stockIds),
      this.instruments.findStatsMany(
        records.map((record) => record.id),
        since,
      ),
    ]);

    const pricesAsOf = latestQuotedAt(records.map((record) => record.quotedAt));
    const rows = records.map((record) => ({
      ...buildScreenerRow({
        record,
        closes: closes.get(record.id) ?? [],
        range52w: stats.get(record.id),
        statements: statements.get(record.id),
        marketDataKind,
      }),
      stale: isStale(record.symbol, record.type, record.quotedAt, pricesAsOf),
    }));
    return {
      rows,
      exchanges: distinctSorted(rows.map((row) => row.exchange)),
      industries: distinctSorted(rows.map((row) => row.industry)),
      pricesAsOf,
    };
  }
}
