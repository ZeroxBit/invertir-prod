import { Logger } from '@nestjs/common';

import { PrismaMarketDataAdmin } from '../db/market-data-admin.store';
import { PrismaSettingsStore } from '../db/settings.store';
import { PrismaService } from '../prisma/prisma.service';
import type { WorkerConfig } from '../config/env.schema';
import { ensureDataKind, type DataKind } from './data-kind';

/**
 * Comprueba, ANTES de arrancar la aplicación de Nest (y con ella BullMQ, el proveedor y los jobs),
 * que la BD contiene el mismo tipo de datos que pide `MARKET_DATA_PROVIDER`. Usa una conexión
 * propia a PostgreSQL que cierra al terminar.
 *
 * @throws {DataKindMismatchError} Si la BD tiene datos de otro tipo.
 */
export async function runDataKindGuard(config: WorkerConfig): Promise<DataKind> {
  const prisma = new PrismaService();
  try {
    return await ensureDataKind({
      settings: new PrismaSettingsStore(prisma),
      admin: new PrismaMarketDataAdmin(prisma),
      provider: config.marketDataProvider,
      logger: new Logger('Datos'),
    });
  } finally {
    await prisma.$disconnect();
  }
}
