import { Inject, Injectable } from '@nestjs/common';
import { compareEarningsItems, type EarningsCalendarResponse } from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { todayForUser } from '../common/dates';
import { MySymbolsService } from '../my-symbols/my-symbols.service';
import { resolveCalendarRange } from './calendar-range';
import { coverageOf, summarizeCalendarState } from './calendar-state';
import { toCalendarItem } from './calendar.mapper';
import { CalendarRepository } from './calendar.repository';
import type { CalendarQueryDto } from './dto/calendar-query.dto';

/**
 * Calendario de resultados. Solo lee la BD: la descarga la hace el worker cada hora y esta ruta
 * nunca se la pide.
 */
@Injectable()
export class CalendarService {
  constructor(
    private readonly repository: CalendarRepository,
    private readonly mySymbols: MySymbolsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Los resultados del rango pedido (por defecto, la semana actual), ordenados, con el instrumento del
   * catálogo y la marca `mine`, más lo descargado y el estado de la descarga.
   *
   * @throws {BadRequestException} Si el rango está al revés o es demasiado largo.
   */
  async list(query: CalendarQueryDto): Promise<EarningsCalendarResponse> {
    const { from, to } = resolveCalendarRange(query, todayForUser(this.clock()));
    const [rows, sync] = await Promise.all([
      this.repository.rows(from, to, query.symbol),
      this.repository.sync(),
    ]);
    // Sin filas no hace falta saber cuáles son mis valores.
    const mine = rows.length === 0 ? new Set<string>() : await this.mySymbols.symbols();
    const items = rows.map((row) => toCalendarItem(row, mine)).sort(compareEarningsItems);
    return { from, to, items, coverage: coverageOf(sync), state: summarizeCalendarState(sync) };
  }
}
