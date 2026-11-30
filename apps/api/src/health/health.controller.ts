import { Controller, Get, Header, HttpStatus, Res } from '@nestjs/common';
import type { HealthStatus } from '@invertir/shared';
import type { Response } from 'express';

import { HealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /**
   * Responde 200 si todo está bien y 503 si algún servicio está caído, siempre con el cuerpo
   * JSON. `Response` es solo un tipo, por eso se importa con `import type` (si no, TS1272
   * con `isolatedModules` + `emitDecoratorMetadata`); las clases inyectadas, en cambio, deben
   * importarse como valor para que Nest lea sus metadatos.
   */
  @Get()
  @Header('Cache-Control', 'no-store')
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthStatus> {
    const result = await this.health.check();
    if (result.status !== 'ok') {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}
