import { Global, Module } from '@nestjs/common';

/** Token de inyección del reloj. En los tests se sustituye por uno fijo. */
export const CLOCK = Symbol('CLOCK');

/** Devuelve la fecha y hora actuales. */
export type Clock = () => Date;

/** Reloj del sistema. */
export const systemClock: Clock = () => new Date();

/** Reloj global de la API (para `generatedAt` de la portada y el periodo de las estadísticas). */
@Global()
@Module({
  providers: [{ provide: CLOCK, useValue: systemClock }],
  exports: [CLOCK],
})
export class ClockModule {}
