import { Module } from '@nestjs/common';

import { MySymbolsService } from './my-symbols.service';

/** «Mis valores» (favoritos y posiciones abiertas), compartido por el calendario y el filtro de acciones. */
@Module({
  providers: [MySymbolsService],
  exports: [MySymbolsService],
})
export class MySymbolsModule {}
