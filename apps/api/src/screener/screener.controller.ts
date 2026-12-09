import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import type { SavedScreen, ScreenerResponse } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { ParseIdPipe } from '../common/parse-id.pipe';
import { RawQuery } from './raw-query';
import type { SavedScreenChanges, SavedScreenData } from './saved-screen-input';
import { ParseCreateSavedScreenPipe, ParseUpdateSavedScreenPipe } from './saved-screen-input.pipes';
import { SavedScreensService } from './saved-screens.service';
import { ScreenerService } from './screener.service';

/**
 * Filtro de acciones. Los parámetros del filtro son los de la URL de la web, que analiza el mismo
 * `parseScreenerParams` de `@invertir/shared`. Nunca pide nada al worker.
 */
@Controller('screener')
export class ScreenerController {
  constructor(
    private readonly screener: ScreenerService,
    private readonly saved: SavedScreensService,
  ) {}

  /** Filas filtradas y ordenadas. 400 con los mensajes de `parseScreenerParams` si hay parámetros inválidos. */
  @Get()
  @CacheControl('no-store')
  list(@RawQuery() params: URLSearchParams): Promise<ScreenerResponse> {
    return this.screener.list(params);
  }

  /** Los filtros guardados, por nombre. Va antes de las rutas con `:id`. */
  @Get('saved')
  @CacheControl('no-store')
  listSaved(): Promise<SavedScreen[]> {
    return this.saved.list();
  }

  /** 201 con el filtro guardado; 409 si el nombre ya existe y 422 si ya hay el máximo de filtros guardados. */
  @Post('saved')
  @CacheControl('no-store')
  create(@Body(ParseCreateSavedScreenPipe) body: SavedScreenData): Promise<SavedScreen> {
    return this.saved.create(body);
  }

  /** 200 con el filtro cambiado. */
  @Patch('saved/:id')
  @CacheControl('no-store')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body(ParseUpdateSavedScreenPipe) body: SavedScreenChanges,
  ): Promise<SavedScreen> {
    return this.saved.update(id, body);
  }

  @Delete('saved/:id')
  @HttpCode(204)
  @CacheControl('no-store')
  async remove(@Param('id', ParseIdPipe) id: number): Promise<void> {
    await this.saved.remove(id);
  }
}
