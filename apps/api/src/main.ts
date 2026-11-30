import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import type { Env } from './config/env.schema';

async function bootstrap(): Promise<void> {
  // abortOnError: false para que un error de arranque (p. ej. una variable de entorno
  // inválida) llegue al catch de abajo en lugar de abortar el proceso dentro de Nest.
  const app = await NestFactory.create(AppModule, { abortOnError: false });
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  configureApp(app, { corsOrigin: config.get('CORS_ORIGIN', { infer: true }) });
  app.enableShutdownHooks();

  const port = config.get('API_PORT', { infer: true });
  await app.listen(port);
  Logger.log(`API escuchando en http://localhost:${port}`, 'Bootstrap');
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  Logger.error(`No se pudo arrancar la API.\n${message}`, 'Bootstrap');
  process.exit(1);
});
