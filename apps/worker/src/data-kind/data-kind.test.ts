import { describe, expect, it } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import {
  DATA_KIND_SETTING,
  DataKindMismatchError,
  dataKindOf,
  ensureDataKind,
  resetCommand,
  type SettingsStore,
} from './data-kind';

class FakeSettings implements SettingsStore {
  readonly values = new Map<string, string>();
  readonly writes: Array<[string, string]> = [];

  async get(key: string): Promise<string | undefined> {
    return this.values.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value);
    this.writes.push([key, value]);
  }
}

function setup(options: { stored?: string; hasCandles?: boolean } = {}) {
  const settings = new FakeSettings();
  if (options.stored !== undefined) settings.values.set(DATA_KIND_SETTING, options.stored);
  const logger = recordingLogger();
  const admin = { hasCandles: async () => options.hasCandles ?? false };
  return { settings, logger, admin };
}

describe('dataKindOf', () => {
  it('mock es mock; twelvedata y live son real', () => {
    expect(dataKindOf('mock')).toBe('mock');
    expect(dataKindOf('twelvedata')).toBe('real');
    expect(dataKindOf('live')).toBe('real');
  });
});

describe('ensureDataKind', () => {
  it('BD nueva sin datos: registra el tipo actual', async () => {
    const { settings, logger, admin } = setup();

    await expect(ensureDataKind({ settings, admin, provider: 'live', logger })).resolves.toBe(
      'real',
    );

    expect(settings.writes).toEqual([['market_data_kind', 'real']]);
    expect(logger.text('warn')).toBe('');
  });

  it('BD sin valor pero con velas: asume mock, lo registra y avisa', async () => {
    const { settings, logger, admin } = setup({ hasCandles: true });

    await expect(ensureDataKind({ settings, admin, provider: 'mock', logger })).resolves.toBe(
      'mock',
    );

    expect(settings.writes).toEqual([['market_data_kind', 'mock']]);
    expect(logger.text('warn')).toContain('se asumen datos simulados (mock)');
  });

  it('BD sin valor, con velas y arrancando con datos reales: asume mock y NO arranca', async () => {
    const { settings, logger, admin } = setup({ hasCandles: true });

    await expect(
      ensureDataKind({ settings, admin, provider: 'twelvedata', logger }),
    ).rejects.toBeInstanceOf(DataKindMismatchError);

    // Queda registrado mock: así el siguiente intento da el mismo mensaje.
    expect(settings.values.get('market_data_kind')).toBe('mock');
    expect(logger.text('warn')).toContain('market-data:reset');
  });

  it('valor igual al actual: sigue sin escribir nada', async () => {
    const { settings, logger, admin } = setup({ stored: 'real', hasCandles: true });

    await expect(ensureDataKind({ settings, admin, provider: 'live', logger })).resolves.toBe(
      'real',
    );
    await expect(ensureDataKind({ settings, admin, provider: 'twelvedata', logger })).resolves.toBe(
      'real',
    );

    expect(settings.writes).toEqual([]);
  });

  it('mock registrado y proveedor real: lanza el error de mezcla sin cambiar nada', async () => {
    const { settings, logger, admin } = setup({ stored: 'mock', hasCandles: true });

    const error = await ensureDataKind({ settings, admin, provider: 'twelvedata', logger }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(DataKindMismatchError);
    expect(settings.writes).toEqual([]);
  });

  it('real registrado y proveedor mock: también lanza', async () => {
    const { settings, logger, admin } = setup({ stored: 'real' });

    await expect(ensureDataKind({ settings, admin, provider: 'mock', logger })).rejects.toThrow(
      DataKindMismatchError,
    );
  });

  it('un valor desconocido se trata como si no hubiera ninguno', async () => {
    const { settings, logger, admin } = setup({ stored: 'otra-cosa' });

    await expect(ensureDataKind({ settings, admin, provider: 'mock', logger })).resolves.toBe(
      'mock',
    );

    expect(settings.values.get('market_data_kind')).toBe('mock');
    expect(logger.text('warn')).toContain('valor desconocido');
  });
});

describe('DataKindMismatchError', () => {
  it('dice qué datos tiene la BD, qué proveedor se pidió y el comando exacto para limpiar', () => {
    const { message } = new DataKindMismatchError('mock', 'twelvedata');

    expect(message).toContain('datos de mercado SIMULADOS (mock)');
    expect(message).toContain('MARKET_DATA_PROVIDER=twelvedata pide datos REALES');
    expect(message).toContain(
      'MARKET_DATA_PROVIDER=twelvedata pnpm --filter @invertir/worker market-data:reset',
    );
    expect(message).toContain('arranca con MARKET_DATA_PROVIDER=mock');
  });

  it('en sentido contrario, el comando deja la BD lista para mock', () => {
    const { message } = new DataKindMismatchError('real', 'mock');

    expect(message).toContain('datos de mercado REALES');
    expect(message).toContain(
      'MARKET_DATA_PROVIDER=mock pnpm --filter @invertir/worker market-data:reset',
    );
  });

  it('resetCommand incluye el proveedor pedido', () => {
    expect(resetCommand('live')).toBe(
      'MARKET_DATA_PROVIDER=live pnpm --filter @invertir/worker market-data:reset',
    );
  });
});
