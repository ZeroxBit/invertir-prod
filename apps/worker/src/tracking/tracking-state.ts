import { Global, Module } from '@nestjs/common';

import type { WorkerConfig } from '../config/env.schema';
import { TRACKING_STATE, WORKER_CONFIG } from '../constants';

/**
 * Estado vivo del seguimiento: los símbolos seguidos (configuración ∪ favoritos) y los intervalos de
 * sondeo vigentes. Lo actualiza `TrackingService` cada vez que recalcula; lo leen los handlers y el
 * latido. Empieza con lo que dice la configuración, hasta el primer cálculo del arranque.
 */
export class TrackingState {
  /** Símbolos seguidos. */
  symbols: string[];
  /** Favoritos (de instrumentos activos) que se tuvieron en cuenta. */
  favorites: string[] = [];
  /** Cada cuántos segundos se sondean las cotizaciones. */
  quoteIntervalSeconds: number;
  /** Cada cuántos segundos se sincronizan las velas de 1 minuto. */
  intradayIntervalSeconds: number;

  constructor(
    config: Pick<
      WorkerConfig,
      'trackedSymbols' | 'quotePollIntervalSeconds' | 'intradaySyncIntervalSeconds'
    >,
  ) {
    this.symbols = [...config.trackedSymbols];
    this.quoteIntervalSeconds = config.quotePollIntervalSeconds;
    this.intradayIntervalSeconds = config.intradaySyncIntervalSeconds;
  }
}

@Global()
@Module({
  providers: [
    {
      provide: TRACKING_STATE,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): TrackingState => new TrackingState(config),
    },
  ],
  exports: [TRACKING_STATE],
})
export class TrackingStateModule {}
