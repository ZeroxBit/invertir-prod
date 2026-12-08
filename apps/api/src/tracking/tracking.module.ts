import { Module } from '@nestjs/common';

import { TrackingRedisService } from './tracking-redis.service';

/** Aviso al worker de los cambios que afectan a los instrumentos seguidos (portafolio y alertas). */
@Module({
  providers: [TrackingRedisService],
  exports: [TrackingRedisService],
})
export class TrackingModule {}
