import { Module } from '@nestjs/common';

import { InstrumentsModule } from '../instruments/instruments.module';
import { TechnicalController } from './technical.controller';
import { TechnicalService } from './technical.service';

/** Análisis técnico bajo demanda (señales por temporalidad) con caché en memoria. */
@Module({
  imports: [InstrumentsModule],
  controllers: [TechnicalController],
  providers: [TechnicalService],
})
export class TechnicalModule {}
