import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { computeRatiosHistory } from '@invertir/fundamentals';
import {
  FINANCIALS_DEFAULT_LIMIT,
  FINANCIALS_MAX_LIMIT,
  isFinancialSic,
  supportsFundamentals,
  type EarningsResponse,
  type FinancialsResponse,
  type FundamentalsOverview,
  type FundamentalsStatus,
  type PeriodType,
  type RatiosHistoryResponse,
  type RecommendationsResponse,
} from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { MarketDataKindService } from '../market-data/market-data-kind.service';
import { FundamentalsRedisService } from './fundamentals-redis.service';
import { FundamentalsRepository } from './fundamentals.repository';
import type { InstrumentLookup } from './fundamentals.types';
import { splitEarnings, toCompanyProfile, toRecommendationTrend, toStatementRow } from './mappers';
import { decideRequest } from './request-policy';
import { buildRatios } from './ratios';

/** Mensaje del 400 al pedir los fundamentales de algo que no es una acción. */
export const NOT_A_STOCK_ERROR = 'Solo las acciones tienen datos fundamentales';

/** Periodos anuales y trimestrales que se leen para calcular los ratios (y sus crecimientos). */
const RATIOS_ANNUAL_ROWS = 3;
const RATIOS_QUARTER_ROWS = 8;

/** Periodos de más que se leen para que el ROE y el ROA del histórico tengan todos sus datos. */
const HISTORY_EXTRA_ROWS: Record<PeriodType, number> = { annual: 1, quarter: 3 };

/** Meses de recomendaciones de analistas que se devuelven. */
const RECOMMENDATION_MONTHS = 12;

/**
 * Número de periodos de `/financials`: el indicado o el predeterminado del periodo (10 años o 12
 * trimestres).
 *
 * @throws {BadRequestException} Si supera el máximo del periodo (12 años o 24 trimestres).
 */
export function resolveFinancialsLimit(period: PeriodType, limit: number | undefined): number {
  if (limit === undefined) return FINANCIALS_DEFAULT_LIMIT[period];
  const max = FINANCIALS_MAX_LIMIT[period];
  if (limit > max) {
    throw new BadRequestException(
      `limit debe ser un número entero entre 1 y ${max} para los periodos ${period === 'annual' ? 'anuales' : 'trimestrales'}`,
    );
  }
  return limit;
}

@Injectable()
export class FundamentalsService {
  constructor(
    private readonly repository: FundamentalsRepository,
    private readonly redis: FundamentalsRedisService,
    private readonly marketDataKind: MarketDataKindService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /**
   * Estado de la carga, perfil y ratios de una acción. Es el ÚNICO endpoint que dispara la carga: si
   * hace falta, escribe la solicitud en la BD y avisa al worker por Redis (ver `decideRequest`).
   *
   * @throws {NotFoundException} Si el instrumento no existe.
   * @throws {BadRequestException} Si no es una acción.
   */
  async getOverview(symbol: string): Promise<FundamentalsOverview> {
    const stock = await this.requireStock(symbol);
    let status = await this.repository.findStatus(stock.id);
    const at = this.now();

    const reason = decideRequest(status, at);
    if (reason !== null && (await this.repository.recordRequest(stock.id, status, at))) {
      await this.redis.publishRequest({ symbol: stock.symbol, reason, at: at.toISOString() });
    }
    // Sin fila antes, ahora existe (la creó esta petición u otra a la vez): se lee su estado real.
    status ??= await this.repository.findStatus(stock.id);

    const [profile, quote, annual, quarter, kind] = await Promise.all([
      this.repository.findProfile(stock.id),
      this.repository.findQuote(stock.id),
      this.repository.findStatements(stock.id, 'annual', RATIOS_ANNUAL_ROWS),
      this.repository.findStatements(stock.id, 'quarter', RATIOS_QUARTER_ROWS),
      // Con cotizaciones simuladas los ratios no pueden usarlas (ver `readPrice`).
      this.marketDataKind.read(),
    ]);

    const hasStatements = annual.length + quarter.length > 0;
    const ratios = hasStatements
      ? buildRatios({
          annual: annual.map(toStatementRow),
          quarter: quarter.map(toStatementRow),
          quote,
          profile,
          profileFetchedAt: status?.finnhubFetchedAt ?? null,
          marketDataKind: kind,
          isFinancial: isFinancialSic(profile?.sicCode),
        })
      : null;

    const overview: FundamentalsOverview = {
      symbol: stock.symbol,
      status: status?.status ?? ('pending' satisfies FundamentalsStatus),
      profile: profile ? toCompanyProfile(profile) : null,
      ratios,
      updatedAt: latest(status?.secFetchedAt, status?.finnhubFetchedAt),
    };
    if (status?.message) overview.message = status.message;
    return overview;
  }

  /** Estados financieros de los últimos periodos, del más reciente al más antiguo. */
  async getFinancials(
    symbol: string,
    period: PeriodType = 'annual',
    limit?: number,
  ): Promise<FinancialsResponse> {
    const count = resolveFinancialsLimit(period, limit);
    const stock = await this.requireStock(symbol);
    const rows = await this.repository.findStatements(stock.id, period, count);
    return {
      symbol: stock.symbol,
      currency: stock.currency,
      periodType: period,
      rows: rows.map(toStatementRow),
    };
  }

  /**
   * Ratios de cada periodo para los gráficos de evolución. Se leen algunos periodos más de los que se
   * devuelven para que el ROE y el ROA de los más antiguos tengan el promedio completo.
   */
  async getRatiosHistory(
    symbol: string,
    period: PeriodType = 'annual',
  ): Promise<RatiosHistoryResponse> {
    const stock = await this.requireStock(symbol);
    const count = FINANCIALS_DEFAULT_LIMIT[period];
    const [profile, rows] = await Promise.all([
      this.repository.findProfile(stock.id),
      this.repository.findStatements(stock.id, period, count + HISTORY_EXTRA_ROWS[period]),
    ]);
    const isFinancial = isFinancialSic(profile?.sicCode);
    const points = computeRatiosHistory(rows.map(toStatementRow), period)
      .slice(0, count)
      .map((point) => (isFinancial ? { ...point, debtToEquity: null } : point));
    return { symbol: stock.symbol, periodType: period, points };
  }

  /** Próximos resultados y resultados ya presentados. */
  async getEarnings(symbol: string): Promise<EarningsResponse> {
    const stock = await this.requireStock(symbol);
    const today = this.now().toISOString().slice(0, 10);
    const { next, history } = splitEarnings(await this.repository.findEarnings(stock.id), today);
    return { symbol: stock.symbol, next, history };
  }

  /** Recomendaciones de los analistas de los últimos meses, del más reciente al más antiguo. */
  async getRecommendations(symbol: string): Promise<RecommendationsResponse> {
    const stock = await this.requireStock(symbol);
    const rows = await this.repository.findRecommendations(stock.id, RECOMMENDATION_MONTHS);
    return { symbol: stock.symbol, trends: rows.map(toRecommendationTrend) };
  }

  private async requireStock(symbol: string): Promise<InstrumentLookup> {
    const instrument = await this.repository.findInstrument(symbol);
    if (instrument === null) {
      throw new NotFoundException(`No existe el instrumento ${symbol}`);
    }
    if (!supportsFundamentals(instrument.type)) {
      throw new BadRequestException(NOT_A_STOCK_ERROR);
    }
    return instrument;
  }
}

/** La más reciente de dos fechas, en ISO 8601, o `null` si no hay ninguna. */
function latest(...dates: (Date | null | undefined)[]): string | null {
  const present = dates.filter((date): date is Date => date instanceof Date);
  if (present.length === 0) return null;
  return new Date(Math.max(...present.map((date) => date.getTime()))).toISOString();
}
