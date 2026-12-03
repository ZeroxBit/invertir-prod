import { Body, Controller, Delete, Get, HttpCode, Param, Put, Res } from '@nestjs/common';
import type { FavoriteItem, FavoritesResponse } from '@invertir/shared';
import type { Response } from 'express';

import { CacheControl } from '../common/cache-control';
import { ParseSymbolPipe } from '../instruments/parse-symbol.pipe';
import { ReorderFavoritesDto } from './dto/reorder-favorites.dto';
import { FavoritesService } from './favorites.service';

/**
 * Favoritos (acciones y ETF), sin usuario.
 *
 * `PUT order` debe declararse ANTES que `PUT :symbol`: si no, `order` se leería como un símbolo
 * (`ORDER` también es un símbolo válido; por eso no se puede marcar como favorito uno que se llame
 * así).
 */
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  @CacheControl('no-store')
  list(): Promise<FavoritesResponse> {
    return this.favorites.list();
  }

  @Put('order')
  @CacheControl('no-store')
  reorder(@Body() body: ReorderFavoritesDto): Promise<FavoritesResponse> {
    return this.favorites.reorder(body.symbols);
  }

  /** 201 si se añade ahora y 200 si ya estaba; el cuerpo es el favorito. */
  @Put(':symbol')
  @CacheControl('no-store')
  async add(
    @Param('symbol', ParseSymbolPipe) symbol: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FavoriteItem> {
    const { item, created } = await this.favorites.add(symbol);
    response.status(created ? 201 : 200);
    return item;
  }

  @Delete(':symbol')
  @HttpCode(204)
  @CacheControl('no-store')
  async remove(@Param('symbol', ParseSymbolPipe) symbol: string): Promise<void> {
    await this.favorites.remove(symbol);
  }
}
