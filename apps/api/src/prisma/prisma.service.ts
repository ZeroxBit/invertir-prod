import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/** Tiempo máximo que se espera a la base de datos en `isHealthy`. */
const HEALTH_CHECK_TIMEOUT_MS = 2000;

/**
 * Cliente de Prisma de la API.
 *
 * No se conecta en `onModuleInit` a propósito: Prisma conecta de forma perezosa en la primera
 * consulta, así que la API arranca aunque la base de datos esté caída.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Comprueba que la base de datos responde (`SELECT 1`). Nunca lanza: devuelve `false`
   * si hay un error o si no responde dentro del tiempo límite.
   */
  async isHealthy(timeoutMs: number = HEALTH_CHECK_TIMEOUT_MS): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Tiempo de espera agotado')), timeoutMs);
    });
    const query = (async () => {
      await this.$queryRaw`SELECT 1`;
      return true;
    })();

    try {
      return await Promise.race([query, timeout]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
