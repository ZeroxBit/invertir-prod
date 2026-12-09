import { Controller, Get, Query } from '@nestjs/common';
import type { EarningsCalendarResponse } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { CalendarService } from './calendar.service';
import { CalendarQueryDto } from './dto/calendar-query.dto';

/** Calendario de resultados de EE.UU. Nunca pide nada al worker: la descarga es periódica. */
@Controller('calendar')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  /** `no-store`: la marca `mine` (favoritos y posiciones) es personal y cambia sin avisar. */
  @Get('earnings')
  @CacheControl('no-store')
  earnings(@Query() query: CalendarQueryDto): Promise<EarningsCalendarResponse> {
    return this.calendar.list(query);
  }
}
