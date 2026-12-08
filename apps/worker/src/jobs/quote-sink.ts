import { quoteCacheKey, type Quote } from '@invertir/shared';

import { QUOTE_TTL_SECONDS } from '../constants';
import type { QuoteStore } from '../db/ports';

/** Parte de la API de un pipeline de ioredis que usa el sink. */
export interface RedisPipelineLike {
  set(key: string, value: string, mode: 'EX', seconds: number): unknown;
  publish(channel: string, message: string): unknown;
  exec(): Promise<Array<[Error | null, unknown]> | null>;
}

/** Parte de la API de ioredis que usa el sink. */
export interface RedisLike {
  pipeline(): RedisPipelineLike;
}

/** Destino de las cotizaciones obtenidas: Redis (caché y pub/sub) y la BD. */
export interface QuoteSink {
  /**
   * Escribe las cotizaciones y devuelve cuántas se guardaron.
   *
   * @param idBySymbol Id del instrumento de cada símbolo, para `quotes_latest`.
   */
  write(quotes: readonly Quote[], idBySymbol: ReadonlyMap<string, number>): Promise<number>;
}

/**
 * Por cada cotización:
 *
 * 1. `SET quote:<símbolo> <Quote en JSON> EX 172800` (la fuente rápida que lee la API);
 * 2. `PUBLISH <canal de cotizaciones> <Quote en JSON>` (tiempo real; el canal lleva el índice de la
 *    conexión, ver `redisChannels`);
 * 3. upsert en `quotes_latest` (respaldo en BD).
 */
export class RedisQuoteSink implements QuoteSink {
  constructor(
    private readonly redis: RedisLike,
    private readonly store: QuoteStore,
    private readonly now: () => Date,
    private readonly channel: string,
  ) {}

  async write(quotes: readonly Quote[], idBySymbol: ReadonlyMap<string, number>): Promise<number> {
    if (quotes.length === 0) return 0;

    const pipeline = this.redis.pipeline();
    for (const quote of quotes) {
      const json = JSON.stringify(quote);
      pipeline.set(quoteCacheKey(quote.symbol), json, 'EX', QUOTE_TTL_SECONDS);
      pipeline.publish(this.channel, json);
    }
    const results = await pipeline.exec();
    const failed = results?.find(([error]) => error !== null);
    if (failed?.[0]) throw new Error(`Redis rechazó una escritura: ${failed[0].message}`);

    await this.store.upsertMany(quotes, idBySymbol, this.now());
    return quotes.length;
  }
}
