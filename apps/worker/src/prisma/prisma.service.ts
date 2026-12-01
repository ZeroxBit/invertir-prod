import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Cliente de Prisma del worker. Conecta de forma perezosa en la primera consulta.
 *
 * Se desconecta en `onApplicationShutdown`, la última fase del apagado: antes, en
 * `beforeApplicationShutdown`, el worker de BullMQ termina el job en curso (que todavía usa la BD).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
