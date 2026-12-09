import { Module } from '@nestjs/common';

import { MySymbolsModule } from '../my-symbols/my-symbols.module';
import { CalendarController } from './calendar.controller';
import { CalendarRepository } from './calendar.repository';
import { CalendarService } from './calendar.service';

/** Calendario de resultados (`GET /calendar/earnings`). */
@Module({
  imports: [MySymbolsModule],
  controllers: [CalendarController],
  providers: [CalendarService, CalendarRepository],
})
export class CalendarModule {}
