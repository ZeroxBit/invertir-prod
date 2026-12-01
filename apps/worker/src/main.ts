import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { parseWorkerConfig } from './config/env.schema';
import { DataKindMismatchError } from './data-kind/data-kind';
import { runDataKindGuard } from './data-kind/startup-guard';
import { describeError } from './jobs/errors';

/** Tiempo máximo para el apagado limpio; pasado ese tiempo se sale a la fuerza. */
const SHUTDOWN_TIMEOUT_MS = 30_000;

async function bootstrap(): Promise<void> {
  // Guarda contra mezclar datos simulados y reales en la misma BD. Va ANTES de crear la aplicación:
  // con ella arrancarían BullMQ (que retoma enseguida los jobs pendientes de otra ejecución) y el
  // proveedor, y no debe haber ninguna llamada al proveedor si la BD tiene datos de otro tipo.
  // `process.env` ya incluye el `.env` de la raíz: `AppConfigModule` lo vuelca al importar `AppModule`.
  await runDataKindGuard(parseWorkerConfig(process.env));

  // abortOnError: false para que un error de arranque (p. ej. una variable de entorno inválida)
  // llegue al catch de abajo en lugar de abortar el proceso dentro de Nest.
  const app = await NestFactory.createApplicationContext(AppModule, { abortOnError: false });

  // Apagado limpio con SIGINT y SIGTERM: `app.close()` cierra el worker de BullMQ (esperando al job
  // en curso), la cola, Redis y Prisma. No se usa `enableShutdownHooks()` porque vuelve a enviar la
  // señal al terminar y el proceso acabaría con un código de señal en lugar de 0.
  let closing = false;
  const shutdown = (signal: string): void => {
    if (closing) return;
    closing = true;
    Logger.log(`Señal ${signal} recibida: apagando el worker...`, 'Apagado');
    const forced = setTimeout(() => {
      Logger.error(
        `El apagado tardó más de ${SHUTDOWN_TIMEOUT_MS / 1000} s: se fuerza la salida`,
        '',
        'Apagado',
      );
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forced.unref();
    app
      .close()
      .then(() => {
        Logger.log('Worker apagado correctamente', 'Apagado');
        process.exit(0);
      })
      .catch((error: unknown) => {
        Logger.error(`Error al apagar el worker: ${describeError(error)}`, '', 'Apagado');
        process.exit(1);
      });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  Logger.log('Worker iniciado', 'Bootstrap');
}

bootstrap().catch((error: unknown) => {
  if (error instanceof DataKindMismatchError) {
    Logger.error(error.message, '', 'Datos');
    process.exit(1);
  }
  Logger.error(`No se pudo arrancar el worker.\n${describeError(error)}`, '', 'Bootstrap');
  process.exit(1);
});
