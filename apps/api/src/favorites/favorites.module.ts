import { Module } from '@nestjs/common';

import { FavoritesController } from './favorites.controller';
import { FavoritesRedisService } from './favorites-redis.service';
import { FavoritesRepository } from './favorites.repository';
import { FavoritesService } from './favorites.service';

/** Favoritos: acciones y ETF marcados por el usuario, con aviso al worker por Redis. */
@Module({
  controllers: [FavoritesController],
  providers: [FavoritesService, FavoritesRepository, FavoritesRedisService],
})
export class FavoritesModule {}
