import { Global, Module } from '@nestjs/common';

import { CLOCK } from '../constants';

/** Reloj inyectable (`CLOCK`): los servicios lo usan en lugar de `new Date()` para poder fijarlo en los tests. */
@Global()
@Module({
  providers: [{ provide: CLOCK, useValue: (): Date => new Date() }],
  exports: [CLOCK],
})
export class ClockModule {}
