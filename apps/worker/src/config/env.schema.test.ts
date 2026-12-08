import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { DEFAULT_TRACKED_SYMBOLS, IRISH_ETFS } from '@invertir/market-data';
import { describe, expect, it } from 'vitest';

import { parseWorkerConfig } from './env.schema';

const DATABASE_URL = 'postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public';
const REDIS_URL = 'redis://localhost:6390';
const base = { DATABASE_URL, REDIS_URL };

const IRISH_SYMBOLS = IRISH_ETFS.map((entry) => entry.instrument.symbol);

describe('parseWorkerConfig', () => {
  it('con el mock usa sondeos cortos y sigue la lista por defecto más los ETF irlandeses', () => {
    const config = parseWorkerConfig(base);

    expect(config.marketDataProvider).toBe('mock');
    expect(config.quotePollIntervalSeconds).toBe(10);
    expect(config.intradaySyncIntervalSeconds).toBe(60);
    expect(config.trackIrishEtfs).toBe(true);
    expect(config.trackedSymbols).toEqual([...DEFAULT_TRACKED_SYMBOLS, ...IRISH_SYMBOLS]);
    expect(config.databaseUrl).toBe(DATABASE_URL);
    expect(config.redisUrl).toBe(REDIS_URL);
    expect(config.warnings).toEqual([]);
  });

  it.each(['twelvedata', 'live'])(
    'con %s usa los intervalos del plan gratuito (900 s y 3600 s)',
    (provider) => {
      const config = parseWorkerConfig({
        ...base,
        MARKET_DATA_PROVIDER: provider,
        TWELVE_DATA_API_KEY: 'x',
      });

      expect(config.marketDataProvider).toBe(provider);
      expect(config.quotePollIntervalSeconds).toBe(900);
      expect(config.intradaySyncIntervalSeconds).toBe(3600);
    },
  );

  it('respeta los intervalos explícitos y normaliza el proveedor', () => {
    const config = parseWorkerConfig({
      ...base,
      MARKET_DATA_PROVIDER: ' LIVE ',
      QUOTE_POLL_INTERVAL_SECONDS: '300',
      INTRADAY_SYNC_INTERVAL_SECONDS: '1800',
    });

    expect(config.marketDataProvider).toBe('live');
    expect(config.quotePollIntervalSeconds).toBe(300);
    expect(config.intradaySyncIntervalSeconds).toBe(1800);
  });

  it('trata las variables vacías como ausentes', () => {
    const config = parseWorkerConfig({
      ...base,
      MARKET_DATA_PROVIDER: '',
      TRACKED_SYMBOLS: '',
      QUOTE_POLL_INTERVAL_SECONDS: '',
      TRACK_IRISH_ETFS: '',
    });

    expect(config.marketDataProvider).toBe('mock');
    expect(config.quotePollIntervalSeconds).toBe(10);
    expect(config.trackedSymbols).toHaveLength(DEFAULT_TRACKED_SYMBOLS.length + IRISH_ETFS.length);
  });

  it('sin TRACK_IRISH_ETFS no añade los ETF irlandeses', () => {
    const config = parseWorkerConfig({ ...base, TRACK_IRISH_ETFS: 'false' });

    expect(config.trackIrishEtfs).toBe(false);
    expect(config.trackedSymbols).toEqual([...DEFAULT_TRACKED_SYMBOLS]);
  });

  it('normaliza TRACKED_SYMBOLS y no repite los irlandeses pedidos a mano', () => {
    const config = parseWorkerConfig({ ...base, TRACKED_SYMBOLS: 'aapl, eur/usd, cspx.l, AAPL' });

    expect(config.trackedSymbols.slice(0, 3)).toEqual(['AAPL', 'EUR/USD', 'CSPX.L']);
    expect(config.trackedSymbols.filter((s) => s === 'CSPX.L')).toHaveLength(1);
    expect(config.trackedSymbols).toHaveLength(3 + IRISH_ETFS.length - 1);
  });

  it('con twelvedata descarta los ETF irlandeses y avisa', () => {
    const config = parseWorkerConfig({
      ...base,
      MARKET_DATA_PROVIDER: 'twelvedata',
      TRACKED_SYMBOLS: 'AAPL,CSPX.L',
    });

    expect(config.trackedSymbols).toEqual(['AAPL']);
    expect(config.warnings).toHaveLength(1);
    expect(config.warnings.join(' ')).toContain('CSPX.L');
  });

  it('falla con un mensaje claro si faltan DATABASE_URL o REDIS_URL', () => {
    expect(() => parseWorkerConfig({ REDIS_URL })).toThrowError(/DATABASE_URL: es obligatoria/);
    expect(() => parseWorkerConfig({ DATABASE_URL })).toThrowError(/REDIS_URL: es obligatoria/);
  });

  it('rechaza URLs de otro tipo', () => {
    expect(() => parseWorkerConfig({ ...base, DATABASE_URL: 'mysql://x/y' })).toThrowError(
      /DATABASE_URL: debe ser una URL de PostgreSQL/,
    );
    expect(() => parseWorkerConfig({ ...base, REDIS_URL: 'http://localhost' })).toThrowError(
      /REDIS_URL: debe ser una URL de Redis/,
    );
  });

  it('rechaza un proveedor desconocido', () => {
    expect(() => parseWorkerConfig({ ...base, MARKET_DATA_PROVIDER: 'yahoo' })).toThrowError(
      /MARKET_DATA_PROVIDER: debe ser uno de: mock, twelvedata, live/,
    );
  });

  it.each(['abc', '0', '-5', '1.5', '90000'])('rechaza el intervalo inválido %j', (value) => {
    expect(() => parseWorkerConfig({ ...base, QUOTE_POLL_INTERVAL_SECONDS: value })).toThrowError(
      /QUOTE_POLL_INTERVAL_SECONDS/,
    );
    expect(() =>
      parseWorkerConfig({ ...base, INTRADAY_SYNC_INTERVAL_SECONDS: value }),
    ).toThrowError(/INTRADAY_SYNC_INTERVAL_SECONDS/);
  });

  it('rechaza un símbolo inválido en TRACKED_SYMBOLS', () => {
    expect(() => parseWorkerConfig({ ...base, TRACKED_SYMBOLS: 'AAPL,@@@' })).toThrowError(
      /TRACKED_SYMBOLS: Símbolo inválido/,
    );
  });

  it('rechaza un TRACK_IRISH_ETFS que no es booleano', () => {
    expect(() => parseWorkerConfig({ ...base, TRACK_IRISH_ETFS: 'quizá' })).toThrowError(
      /TRACK_IRISH_ETFS: debe ser true o false/,
    );
  });

  it('SEC_USER_AGENT y FINNHUB_API_KEY son opcionales y se recortan', () => {
    expect(parseWorkerConfig(base)).toMatchObject({
      secUserAgent: undefined,
      finnhubApiKey: undefined,
    });
    expect(
      parseWorkerConfig({
        ...base,
        SEC_USER_AGENT: '  Persona Prueba persona.prueba@ejemplo.invalid ',
        FINNHUB_API_KEY: ' fh_clave ',
      }),
    ).toMatchObject({
      secUserAgent: 'Persona Prueba persona.prueba@ejemplo.invalid',
      finnhubApiKey: 'fh_clave',
    });
    expect(
      parseWorkerConfig({ ...base, SEC_USER_AGENT: '   ', FINNHUB_API_KEY: '' }).secUserAgent,
    ).toBeUndefined();
  });

  it('los fundamentales funcionan igual con el proveedor mock', () => {
    const config = parseWorkerConfig({
      ...base,
      MARKET_DATA_PROVIDER: 'mock',
      SEC_USER_AGENT: 'Persona Prueba persona.prueba@ejemplo.invalid',
    });

    expect(config.marketDataProvider).toBe('mock');
    expect(config.secUserAgent).toBeDefined();
  });

  it('no incluye claves ni URLs en los mensajes de error', () => {
    let message = '';
    try {
      parseWorkerConfig({ ...base, DATABASE_URL: 'mysql://usuario:clave_secreta@host/db' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('DATABASE_URL');
    expect(message).not.toContain('clave_secreta');
  });
});

describe('parseWorkerConfig con variables vacías (como en .env.example)', () => {
  it.each([
    ['mock', 10, 60],
    ['twelvedata', 900, 3600],
    ['live', 900, 3600],
  ])(
    'con %s, QUOTE_POLL_INTERVAL_SECONDS e INTRADAY_SYNC_INTERVAL_SECONDS vacíos usan %i s y %i s',
    (provider, quoteSeconds, intradaySeconds) => {
      const config = parseWorkerConfig({
        ...base,
        MARKET_DATA_PROVIDER: provider,
        TWELVE_DATA_API_KEY: 'x',
        QUOTE_POLL_INTERVAL_SECONDS: '',
        INTRADAY_SYNC_INTERVAL_SECONDS: '',
      });

      expect(config.quotePollIntervalSeconds).toBe(quoteSeconds);
      expect(config.intradaySyncIntervalSeconds).toBe(intradaySeconds);
    },
  );

  it('los intervalos vacíos se tratan como ausentes, pero uno informado se respeta', () => {
    const config = parseWorkerConfig({
      ...base,
      QUOTE_POLL_INTERVAL_SECONDS: '',
      INTRADAY_SYNC_INTERVAL_SECONDS: '120',
    });

    expect(config.quotePollIntervalSeconds).toBe(10);
    expect(config.intradaySyncIntervalSeconds).toBe(120);
  });

  it('la plantilla .env.example es una configuración válida del worker, con los valores por defecto', () => {
    const template = readFileSync(
      resolve(__dirname, '..', '..', '..', '..', '.env.example'),
      'utf8',
    );
    const env: Record<string, string> = {};
    for (const line of template.split('\n')) {
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
      if (match) env[match[1] as string] = match[2] as string;
    }

    // La plantilla trae las tres variables del worker, con el valor por defecto.
    expect(env).toMatchObject({
      QUOTE_POLL_INTERVAL_SECONDS: '',
      INTRADAY_SYNC_INTERVAL_SECONDS: '',
      TRACK_IRISH_ETFS: 'true',
    });
    const config = parseWorkerConfig(env);

    expect(config.marketDataProvider).toBe('mock');
    expect(config.quotePollIntervalSeconds).toBe(10);
    expect(config.intradaySyncIntervalSeconds).toBe(60);
    expect(config.trackIrishEtfs).toBe(true);
    expect(config.warnings).toEqual([]);
  });
});
