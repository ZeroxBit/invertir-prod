import { Inject, Injectable, Logger } from '@nestjs/common';
import { quoteCacheKey, type Quote } from '@invertir/shared';

import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { toQuote } from '../instruments/instruments.mapper';
import { parseQuoteJson } from '../realtime/quote-parser';
import { REDIS_COMMANDS } from '../redis/redis.constants';
import { isRedisReady, type RedisCommands } from '../redis/redis.types';
import { PrismaService } from '../prisma/prisma.service';

/** Cada cuánto como mucho se avisa de un fallo de Redis. */
const WARN_INTERVAL_MS = 30_000;

/**
 * Lee las últimas cotizaciones de varios símbolos: primero de Redis (`quote:<símbolo>`, lo que
 * guarda el worker en cada actualización) y, para los que no estén o no sean válidos, de
 * `quotes_latest`. Con Redis caído o lento sigue con la BD: nunca falla por Redis.
 */
@Injectable()
export class QuoteReaderService {
  private readonly logger = new Logger('Cotizaciones');
  private readonly warnRedis = throttle((error: unknown) => {
    this.logger.warn(
      `No se pudieron leer las cotizaciones de Redis (se usa la base de datos): ${describeError(error)}`,
    );
  }, WARN_INTERVAL_MS);

  constructor(
    @Inject(REDIS_COMMANDS) private readonly redis: RedisCommands,
    private readonly prisma: PrismaService,
  ) {}

  /** Cotización de cada símbolo que la tenga, por símbolo. Los que no tienen ninguna no aparecen. */
  async readMany(symbols: readonly string[]): Promise<Map<string, Quote>> {
    const wanted = [...new Set(symbols)];
    const quotes = new Map<string, Quote>();
    if (wanted.length === 0) return quotes;

    for (const [symbol, quote] of await this.fromRedis(wanted)) quotes.set(symbol, quote);

    const missing = wanted.filter((symbol) => !quotes.has(symbol));
    if (missing.length > 0) {
      for (const [symbol, quote] of await this.fromDatabase(missing)) quotes.set(symbol, quote);
    }
    return quotes;
  }

  private async fromRedis(symbols: readonly string[]): Promise<Map<string, Quote>> {
    const found = new Map<string, Quote>();
    if (!isRedisReady(this.redis)) {
      this.warnRedis(new Error('la conexión con Redis no está lista'));
      return found;
    }
    let values: Array<string | null>;
    try {
      values = await this.redis.mget(...symbols.map(quoteCacheKey));
    } catch (error) {
      this.warnRedis(error);
      return found;
    }
    for (const [index, value] of values.entries()) {
      if (value === null) continue;
      const quote = parseQuoteJson(value);
      // Un valor de otro símbolo (clave corrupta) o roto no se usa: se lee de la BD.
      if (quote !== null && quote.symbol === symbols[index]) found.set(quote.symbol, quote);
    }
    return found;
  }

  private async fromDatabase(symbols: readonly string[]): Promise<Map<string, Quote>> {
    const rows = await this.prisma.quoteLatest.findMany({
      where: { instrument: { symbol: { in: [...symbols] } } },
      select: {
        price: true,
        change: true,
        changePercent: true,
        volume: true,
        previousClose: true,
        dayHigh: true,
        dayLow: true,
        quotedAt: true,
        instrument: { select: { symbol: true } },
      },
    });
    return new Map(rows.map((row) => [row.instrument.symbol, toQuote(row.instrument.symbol, row)]));
  }
}
