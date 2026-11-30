import { RequestMethod, ValidationPipe, type INestApplication } from '@nestjs/common';
import helmet from 'helmet';

/** Prefijo global de la API. `GET /health` queda fuera para los sondeos de infraestructura. */
export const API_PREFIX = 'api/v1';

export interface AppSetupOptions {
  /** Único origen al que se permite CORS (la URL de la web). */
  corsOrigin: string;
}

/**
 * Configuración HTTP común de la API. Se usa en `main.ts` y en los tests e2e, para que las
 * pruebas ejerciten exactamente la misma configuración que producción.
 */
export function configureApp(app: INestApplication, options: AppSetupOptions): void {
  app.use(helmet());
  app.enableCors({ origin: options.corsOrigin, credentials: true });
  app.setGlobalPrefix(API_PREFIX, {
    exclude: [{ path: 'health', method: RequestMethod.GET }],
  });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
}
