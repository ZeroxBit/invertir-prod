import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import type { AlertItem, AlertPreview, AlertsResponse } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { ParseIdPipe } from '../common/parse-id.pipe';
import type { AlertChanges, NewAlertData } from './alert-input';
import { AlertsService } from './alerts.service';
import { AlertsQueryDto } from './dto/alerts-query.dto';
import { ParseCreateAlertPipe, ParseUpdateAlertPipe } from './parse-alert-input.pipes';

/** Alertas de precio, cambio % del día, RSI y media móvil, sin usuario. */
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  @CacheControl('no-store')
  list(@Query() query: AlertsQueryDto): Promise<AlertsResponse> {
    return this.alerts.list(query.symbol);
  }

  /**
   * Vista previa del formulario: el valor actual de la condición y si ya se cumple. 200 (no crea
   * nada). Va antes de las rutas con `:id`.
   */
  @Post('preview')
  @HttpCode(200)
  @CacheControl('no-store')
  preview(@Body(ParseCreateAlertPipe) body: NewAlertData): Promise<AlertPreview> {
    return this.alerts.preview(body);
  }

  /** 201 con la alerta creada. */
  @Post()
  @CacheControl('no-store')
  create(@Body(ParseCreateAlertPipe) body: NewAlertData): Promise<AlertItem> {
    return this.alerts.create(body);
  }

  /** 200 con la alerta cambiada. */
  @Patch(':id')
  @CacheControl('no-store')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body(ParseUpdateAlertPipe) body: AlertChanges,
  ): Promise<AlertItem> {
    return this.alerts.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @CacheControl('no-store')
  async remove(@Param('id', ParseIdPipe) id: number): Promise<void> {
    await this.alerts.remove(id);
  }
}
