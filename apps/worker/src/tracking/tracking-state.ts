import { Global, Module } from '@nestjs/common';

import type { WorkerConfig } from '../config/env.schema';
import { TRACKING_STATE, WORKER_CONFIG } from '../constants';

/**
 * Estado vivo del seguimiento: los símbolos seguidos (configuración ∪ favoritos ∪ posiciones abiertas
 * ∪ alertas activas), los pares de divisas solo diarios, los instrumentos de los que solo se carga el
 * histórico diario y los intervalos de sondeo vigentes. Lo actualiza `TrackingService` cada vez que
 * recalcula; lo leen los handlers y el latido. Empieza con lo que dice la configuración, hasta el
 * primer cálculo del arranque.
 */
export class TrackingState {
  /** Símbolos seguidos. */
  symbols: string[];
  /** Favoritos (de instrumentos activos) que se tuvieron en cuenta. */
  favorites: string[] = [];
  /** Instrumentos activos con una posición abierta que se tuvieron en cuenta. */
  positions: string[] = [];
  /** Instrumentos activos con alguna alerta `active` que se tuvieron en cuenta. */
  alerts: string[] = [];
  /**
   * Pares de divisas que solo sirven para convertir el portafolio (`EUR/USD`, `GBP/USD`, `USD/MXN`):
   * se cargan solo con vela diaria y NO son `is_tracked`. Un par que ya se sigue del todo no aparece
   * aquí.
   */
  dailyOnly: string[] = [];
  /**
   * Instrumentos activos con alguna operación que no se siguen (típicamente, posiciones ya cerradas):
   * se les carga UNA vez el histórico diario (`backfill`, solo `1d`) para que el gráfico del
   * portafolio no tenga huecos. Sin cotizaciones, sin intradía, sin `is_tracked` y sin `daily-sync`
   * posterior. No se refrescan: solo se completa el tramo si sus velas terminan antes de su última
   * operación (ver `BackfillHandler`).
   */
  historyOnly: string[] = [];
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
