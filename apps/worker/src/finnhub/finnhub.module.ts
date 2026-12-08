import { FinnhubClient } from '@invertir/fundamentals';
import { Module } from '@nestjs/common';

import type { WorkerConfig } from '../config/env.schema';
import { FINNHUB_SOURCE, WORKER_CONFIG } from '../constants';

/**
 * El cliente de Finnhub del proceso: UNA sola instancia, compartida por los fundamentales y las
 * noticias. El límite de peticiones (50 de las 60 por minuto del plan gratuito) lo lleva cada
 * instancia, así que con dos clientes el worker podría superarlo.
 *
 * El valor es `null` sin `FINNHUB_API_KEY`: ningún módulo hace entonces peticiones a Finnhub.
 */
@Module({
  providers: [
    {
      provide: FINNHUB_SOURCE,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): FinnhubClient | null =>
        config.finnhubApiKey ? new FinnhubClient({ apiKey: config.finnhubApiKey }) : null,
    },
  ],
  exports: [FINNHUB_SOURCE],
})
export class FinnhubModule {}
