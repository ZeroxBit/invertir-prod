import { Inject, Injectable } from '@nestjs/common';
import type { MarketDataKind } from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { TtlCache } from '../common/ttl-cache';
import { PrismaService } from '../prisma/prisma.service';

/** Clave de `app_settings` en la que el worker anota el origen de las cotizaciones. */
export const MARKET_DATA_KIND_SETTING = 'market_data_kind';

/**
 * Cuánto se recuerda el valor leído. El tipo de datos solo cambia al reiniciar el worker con otro
 * proveedor, así que unos segundos de retraso no importan y se evita una consulta por petición.
 */
export const MARKET_DATA_KIND_TTL_MS = 30_000;

const CACHE_KEY = MARKET_DATA_KIND_SETTING;

/**
 * Origen de las cotizaciones guardadas (`app_settings.market_data_kind`): `mock` si son precios
 * simulados de desarrollo y `real` si vienen de un proveedor de mercado.
 *
 * La lectura se guarda {@link MARKET_DATA_KIND_TTL_MS} (también cuando no hay valor), y las
 * lecturas simultáneas comparten una sola consulta. Los fallos no se guardan.
 */
@Injectable()
export class MarketDataKindService {
  private readonly cache: TtlCache<MarketDataKind | null>;
  private pending: Promise<MarketDataKind | null> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) now: Clock,
  ) {
    this.cache = new TtlCache({
      ttlMs: MARKET_DATA_KIND_TTL_MS,
      maxEntries: 1,
      now: () => now().getTime(),
    });
  }

  /**
   * El tipo de datos registrado, o `null` si no hay valor (base de datos nueva) o no es `mock` ni
   * `real`. Quien decide con él trata `null` como datos reales.
   *
   * @throws Si la base de datos falla: no se adivina un valor, el error llega a quien llama.
   */
  async read(): Promise<MarketDataKind | null> {
    const cached = this.cache.get(CACHE_KEY);
    if (cached !== undefined) return cached;
    this.pending ??= this.load().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async load(): Promise<MarketDataKind | null> {
    const row = await this.prisma.appSetting.findUnique({
      where: { key: MARKET_DATA_KIND_SETTING },
      select: { value: true },
    });
    const kind = row?.value === 'mock' || row?.value === 'real' ? row.value : null;
    this.cache.set(CACHE_KEY, kind);
    return kind;
  }
}
