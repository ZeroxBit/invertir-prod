import { Module } from '@nestjs/common';

import { InstrumentsModule } from '../instruments/instruments.module';
import { InstrumentNewsController, NewsController } from './news.controller';
import { NewsRedisService } from './news-redis.service';
import { NewsRepository } from './news.repository';
import { NewsService } from './news.service';

/** Noticias: las generales (`GET /news`) y las de la ficha de un instrumento (`GET /instruments/:symbol/news`). */
@Module({
  imports: [InstrumentsModule],
  controllers: [NewsController, InstrumentNewsController],
  providers: [NewsService, NewsRepository, NewsRedisService],
})
export class NewsModule {}
