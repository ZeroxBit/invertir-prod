import { Injectable } from '@nestjs/common';

import type { SettingsStore } from '../data-kind/data-kind';
import { PrismaService } from '../prisma/prisma.service';

/** `app_settings`: ajustes clave-valor de la BD. */
@Injectable()
export class PrismaSettingsStore implements SettingsStore {
  constructor(private readonly prisma: PrismaService) {}

  async get(key: string): Promise<string | undefined> {
    const row = await this.prisma.appSetting.findUnique({ where: { key } });
    return row?.value;
  }

  async set(key: string, value: string): Promise<void> {
    await this.prisma.appSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
}
