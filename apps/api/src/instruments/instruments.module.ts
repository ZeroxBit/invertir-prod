import { Module } from '@nestjs/common';

import { InstrumentsController } from './instruments.controller';
import { InstrumentsRepository } from './instruments.repository';
import { InstrumentsService } from './instruments.service';

@Module({
  controllers: [InstrumentsController],
  providers: [InstrumentsService, InstrumentsRepository],
  // Lo usa también el análisis técnico (`TechnicalModule`).
  exports: [InstrumentsRepository],
})
export class InstrumentsModule {}
