import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MAX_FAVORITES,
  isFavoritable,
  type FavoriteItem,
  type FavoritesEvent,
  type FavoritesResponse,
} from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { toOverviewItem } from '../markets/overview';
import { FavoritesRedisService } from './favorites-redis.service';
import { FavoritesRepository } from './favorites.repository';
import type { FavoriteRow } from './favorites.types';

/** Mensaje del 400 al marcar un instrumento que no es una acción ni un ETF. */
export const NOT_FAVORITABLE_ERROR = 'Solo se pueden añadir acciones y ETF a favoritos';

/** Mensaje del 400 al marcar un instrumento dado de baja. */
export const INACTIVE_ERROR = 'Este instrumento está dado de baja y no se puede añadir a favoritos';

/** Mensaje del 409 al superar el máximo. */
export const LIMIT_REACHED_ERROR = `Has alcanzado el máximo de ${MAX_FAVORITES} favoritos`;

/** Un favorito de la lista: el elemento de la portada con su posición y su fecha. */
export function toFavoriteItem(row: FavoriteRow): FavoriteItem {
  return { ...toOverviewItem(row), position: row.position, addedAt: row.addedAt.toISOString() };
}

@Injectable()
export class FavoritesService {
  constructor(
    private readonly repository: FavoritesRepository,
    private readonly redis: FavoritesRedisService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** Favoritos en orden, el máximo permitido y el intervalo de sondeo del worker (o `null`). */
  async list(): Promise<FavoritesResponse> {
    const [rows, quoteIntervalSeconds] = await Promise.all([
      this.repository.list(),
      this.redis.readQuoteInterval(),
    ]);
    return { items: rows.map(toFavoriteItem), max: MAX_FAVORITES, quoteIntervalSeconds };
  }

  /**
   * Marca un instrumento como favorito (idempotente). `created` es `true` si se añadió ahora y
   * `false` si ya lo era; solo en el primer caso se avisa al worker.
   *
   * @throws {NotFoundException} Si el instrumento no existe.
   * @throws {BadRequestException} Si no es una acción ni un ETF, o está dado de baja.
   * @throws {ConflictException} Si ya hay {@link MAX_FAVORITES} favoritos.
   */
  async add(symbol: string): Promise<{ item: FavoriteItem; created: boolean }> {
    const instrument = await this.repository.findInstrument(symbol);
    if (instrument === null) {
      throw new NotFoundException(`No existe el instrumento ${symbol}`);
    }
    if (!isFavoritable(instrument.type)) {
      throw new BadRequestException(NOT_FAVORITABLE_ERROR);
    }
    if (!instrument.isActive) {
      throw new BadRequestException(INACTIVE_ERROR);
    }

    const outcome = await this.repository.add(instrument.id, MAX_FAVORITES);
    if (outcome === 'limit') {
      throw new ConflictException(LIMIT_REACHED_ERROR);
    }
    if (outcome === 'added') {
      await this.notify({ action: 'added', symbol: instrument.symbol });
    }

    const row = await this.repository.findFavorite(instrument.id);
    if (row === null) {
      // Otra petición lo quitó entre medias.
      throw new ConflictException('El favorito se quitó mientras se añadía: vuelve a intentarlo');
    }
    return { item: toFavoriteItem(row), created: outcome === 'added' };
  }

  /** Quita un favorito y recompacta las posiciones (idempotente). Solo avisa si había algo que quitar. */
  async remove(symbol: string): Promise<void> {
    const removed = await this.repository.remove(symbol);
    if (removed) {
      await this.notify({ action: 'removed', symbol });
    }
  }

  /**
   * Reordena los favoritos: `symbols` debe ser una permutación exacta de los actuales. Solo avisa
   * al worker si el orden cambió de verdad.
   *
   * @throws {BadRequestException} Si sobra, falta o se repite algún símbolo.
   */
  async reorder(symbols: readonly string[]): Promise<FavoritesResponse> {
    const result = await this.repository.reorder(symbols);
    if (!result.ok) {
      throw new BadRequestException(result.message);
    }
    if (result.changed) {
      await this.notify({ action: 'reordered' });
    }
    return this.list();
  }

  private async notify(event: Omit<FavoritesEvent, 'at'>): Promise<void> {
    await this.redis.publish({ ...event, at: this.now().toISOString() });
  }
}
