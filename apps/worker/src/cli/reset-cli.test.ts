import { describe, expect, it, vi } from 'vitest';

import {
  DATA_KIND_SETTING,
  type MarketDataAdmin,
  type SettingsStore,
} from '../data-kind/data-kind';
import type { RedisQuoteKeys } from '../data-kind/reset';
import {
  isConfirmation,
  isLocalUrl,
  parseResetArgs,
  runMarketDataReset,
  type CliIo,
  type ResetConnections,
} from './reset-cli';

const ENV = {
  DATABASE_URL: 'postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public',
  REDIS_URL: 'redis://:clave_secreta@localhost:6390/2',
  MARKET_DATA_PROVIDER: 'mock',
};

function setup(
  options: { answers?: string[]; env?: Record<string, string>; heartbeat?: boolean } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const questions: string[] = [];
  const answers = [...(options.answers ?? [])];
  const calls: string[] = [];
  const values = new Map<string, string>([[DATA_KIND_SETTING, 'real']]);

  const io: CliIo = {
    print: (text) => out.push(text),
    printError: (text) => err.push(text),
    ask: async (question) => {
      questions.push(question);
      return answers.shift() ?? '';
    },
  };
  const admin: MarketDataAdmin = {
    hasCandles: async () => true,
    counts: async () => ({ candles1m: 500, candles1d: 40, quotesLatest: 8 }),
    truncate: async () => {
      calls.push('truncate');
    },
  };
  const settings: SettingsStore = {
    get: async (key) => values.get(key),
    set: async (key, value) => {
      calls.push(`set ${key}=${value}`);
      values.set(key, value);
    },
  };
  const redis: RedisQuoteKeys & { hasKey(key: string): Promise<boolean> } = {
    scanKeys: async () => ['quote:AAPL', 'quote:BTC/USD', 'quote:EUR/USD'],
    deleteKeys: async (keys) => {
      calls.push(`del ${keys.length}`);
      return keys.length;
    },
    hasKey: async () => options.heartbeat ?? false,
  };
  const close = vi.fn(async () => undefined);
  const connect = vi.fn((): ResetConnections => ({ admin, settings, redis, close }));
  const run = (argv: string[] = []) =>
    runMarketDataReset({ argv, env: options.env ?? ENV, io, connect });
  return { run, out, err, questions, calls, connect, close, values };
}

describe('isLocalUrl', () => {
  it.each([
    'postgresql://u:p@localhost:5442/db',
    'postgresql://u:p@127.0.0.1:5442/db',
    'redis://[::1]:6390',
  ])('%s es local', (url) => {
    expect(isLocalUrl(url)).toBe(true);
  });

  it.each([
    'postgresql://u:p@db.example.com:5432/db',
    'postgresql://u:p@10.0.0.5:5432/db',
    'postgresql://u:p@localhost.evil.com:5432/db',
    'no es una url',
  ])('%s NO es local', (url) => {
    expect(isLocalUrl(url)).toBe(false);
  });
});

describe('parseResetArgs e isConfirmation', () => {
  it('reconoce --yes, -y y --help', () => {
    expect(parseResetArgs(['--yes'])).toEqual({ yes: true, help: false, unknown: [] });
    expect(parseResetArgs(['-y']).yes).toBe(true);
    expect(parseResetArgs(['--help']).help).toBe(true);
    expect(parseResetArgs(['--borra']).unknown).toEqual(['--borra']);
  });

  it('solo «si» (con o sin tilde, sin distinguir mayúsculas) confirma', () => {
    for (const answer of ['si', 'SI', ' sí ', 'Si']) expect(isConfirmation(answer)).toBe(true);
    for (const answer of ['', 'no', 's', 'yes', 'sii']) expect(isConfirmation(answer)).toBe(false);
  });
});

describe('runMarketDataReset', () => {
  it('muestra la BD y el índice de Redis (sin credenciales) y pide confirmación', async () => {
    const { run, out, questions } = setup({ answers: ['si'] });

    await run();

    const text = out.join('\n');
    expect(text).toContain('PostgreSQL: postgresql://localhost:5442/invertir');
    expect(text).toContain('Redis: redis://localhost:6390, índice 2: 3 claves quote:*');
    expect(text).toContain('candles_1m: 500 filas');
    expect(text).toContain('quotes_latest: 8 filas');
    expect(text).not.toContain('invertir_dev');
    expect(text).not.toContain('clave_secreta');
    expect(questions).toEqual(['Escribe "si" para continuar: ']);
  });

  it('con «si» borra, registra el tipo del proveedor y devuelve 0', async () => {
    const { run, calls, values, close } = setup({ answers: ['si'] });

    expect(await run()).toBe(0);

    expect(calls).toEqual(['truncate', 'del 3', 'set market_data_kind=mock']);
    expect(values.get(DATA_KIND_SETTING)).toBe('mock');
    expect(close).toHaveBeenCalledOnce();
  });

  it('registra real cuando MARKET_DATA_PROVIDER es twelvedata o live', async () => {
    for (const provider of ['twelvedata', 'live']) {
      const { run, values } = setup({
        answers: ['si'],
        env: { ...ENV, MARKET_DATA_PROVIDER: provider },
      });
      await run();
      expect(values.get(DATA_KIND_SETTING)).toBe('real');
    }
  });

  it.each(['no', '', 'quizá'])(
    'con la respuesta %j cancela, no borra nada y devuelve 0',
    async (answer) => {
      const { run, calls, out } = setup({ answers: [answer] });

      expect(await run()).toBe(0);

      expect(calls).toEqual([]);
      expect(out.join('\n')).toContain('Cancelado');
    },
  );

  it('con --yes no pregunta', async () => {
    const { run, questions, calls } = setup();

    expect(await run(['--yes'])).toBe(0);

    expect(questions).toEqual([]);
    expect(calls).toContain('truncate');
  });

  it('se niega si DATABASE_URL no apunta a localhost, sin conectarse', async () => {
    const { run, err, connect, calls } = setup({
      env: { ...ENV, DATABASE_URL: 'postgresql://u:secreta@db.example.com:5432/invertir' },
    });

    expect(await run(['--yes'])).toBe(1);

    expect(err.join('\n')).toContain('solo se limpia una base de datos y un Redis locales');
    expect(err.join('\n')).not.toContain('secreta');
    expect(connect).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('también se niega si REDIS_URL no es local', async () => {
    const { run, connect } = setup({
      env: { ...ENV, REDIS_URL: 'redis://cache.example.com:6379' },
    });

    expect(await run(['--yes'])).toBe(1);
    expect(connect).not.toHaveBeenCalled();
  });

  it('avisa si hay un latido reciente del worker', async () => {
    const { run, out } = setup({ answers: ['si'], heartbeat: true });

    await run();

    expect(out.join('\n')).toContain('sigue en marcha');
  });

  it('rechaza argumentos desconocidos y entornos inválidos', async () => {
    expect(await setup().run(['--todo'])).toBe(1);

    const invalid = setup({ env: { REDIS_URL: ENV.REDIS_URL } });
    expect(await invalid.run(['--yes'])).toBe(1);
    expect(invalid.err.join('\n')).toContain('DATABASE_URL');
  });

  it('si algo falla al borrar devuelve 1, cierra las conexiones y no filtra credenciales', async () => {
    const harness = setup({ answers: ['si'] });
    harness.connect.mockImplementationOnce(() => ({
      admin: {
        hasCandles: async () => true,
        counts: async () => ({ candles1m: 1, candles1d: 1, quotesLatest: 1 }),
        truncate: async () => {
          throw new Error('fallo con postgresql://u:clave_secreta@localhost/db');
        },
      },
      settings: { get: async () => undefined, set: async () => undefined },
      redis: { scanKeys: async () => [], deleteKeys: async () => 0, hasKey: async () => false },
      close: harness.close,
    }));

    expect(await harness.run()).toBe(1);

    expect(harness.err.join('\n')).toContain('No se pudo limpiar');
    expect(harness.err.join('\n')).not.toContain('clave_secreta');
    expect(harness.close).toHaveBeenCalledOnce();
  });
});
