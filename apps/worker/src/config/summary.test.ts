import { describe, expect, it } from 'vitest';

import { parseWorkerConfig } from './env.schema';
import { buildStartupSummary } from './summary';

const base = {
  DATABASE_URL: 'postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public',
  REDIS_URL: 'redis://:clave_secreta@localhost:6390/1',
};

describe('buildStartupSummary', () => {
  it('con el mock no estima créditos', () => {
    const { lines, warnings } = buildStartupSummary(parseWorkerConfig(base), base);

    expect(lines.join('\n')).toContain('Proveedor de datos: mock');
    expect(lines.join('\n')).not.toContain('créditos');
    expect(warnings).toEqual([]);
  });

  it('no incluye contraseñas ni claves', () => {
    const env = { ...base, TWELVE_DATA_API_KEY: 'CLAVE_DE_API' };
    const { lines } = buildStartupSummary(parseWorkerConfig(env), env);
    const text = lines.join('\n');

    expect(text).not.toContain('invertir_dev');
    expect(text).not.toContain('clave_secreta');
    expect(text).not.toContain('CLAVE_DE_API');
    expect(text).toContain('postgresql://localhost:5442/invertir');
    expect(text).toContain('redis://localhost:6390/1');
  });

  it('con un proveedor real estima el gasto del plan gratuito y no avisa con los valores por defecto', () => {
    const env = { ...base, MARKET_DATA_PROVIDER: 'live', TWELVE_DATA_API_KEY: 'x' };
    const { lines, warnings } = buildStartupSummary(parseWorkerConfig(env), env);

    expect(lines.join('\n')).toContain('638 de 800');
    expect(warnings).toEqual([]);
  });

  it('avisa si el sondeo no cabe en el plan', () => {
    const env = {
      ...base,
      MARKET_DATA_PROVIDER: 'twelvedata',
      TWELVE_DATA_API_KEY: 'x',
      QUOTE_POLL_INTERVAL_SECONDS: '60',
    };
    const { warnings } = buildStartupSummary(parseWorkerConfig(env), env);

    expect(warnings.some((w) => w.includes('créditos de Twelve Data'))).toBe(true);
  });

  it('usa los límites del plan de TWELVE_DATA_CREDITS_PER_DAY', () => {
    const env = {
      ...base,
      MARKET_DATA_PROVIDER: 'twelvedata',
      TWELVE_DATA_API_KEY: 'x',
      TWELVE_DATA_CREDITS_PER_DAY: '5000',
      QUOTE_POLL_INTERVAL_SECONDS: '120',
    };
    const { lines } = buildStartupSummary(parseWorkerConfig(env), env);

    expect(lines.join('\n')).toContain('de 5000');
  });

  it('indica si los fundamentales están configurados, sin revelar el correo ni la clave', () => {
    const env = {
      ...base,
      SEC_USER_AGENT: 'Persona Prueba persona.prueba@ejemplo.invalid',
      FINNHUB_API_KEY: 'fh_clave_secreta',
    };
    const configured = buildStartupSummary(parseWorkerConfig(env), env).lines.join('\n');
    const missing = buildStartupSummary(parseWorkerConfig(base), base).lines.join('\n');

    expect(configured).toContain('Fundamentales: SEC configurada; Finnhub configurado');
    expect(configured).not.toContain('persona.prueba');
    expect(configured).not.toContain('fh_clave_secreta');
    expect(missing).toContain('SEC SIN configurar (falta SEC_USER_AGENT); Finnhub sin clave');
  });

  it('pasa los avisos de configuración', () => {
    const env = { ...base, MARKET_DATA_PROVIDER: 'twelvedata', TRACKED_SYMBOLS: 'AAPL,CSPX.L' };
    const { warnings } = buildStartupSummary(parseWorkerConfig(env), env);

    expect(warnings.some((w) => w.includes('CSPX.L'))).toBe(true);
  });
  it('cuenta cada origen del seguimiento con su singular o plural y lista los pares solo diarios', () => {
    const config = parseWorkerConfig({ ...base, TRACK_IRISH_ETFS: 'false' });
    const { lines } = buildStartupSummary(config, base, {
      symbols: ['AAPL', 'AMD', 'MSFT', 'NVDA', 'KO'],
      favorites: ['AMD'],
      positions: ['MSFT', 'KO'],
      alerts: ['NVDA'],
      dailyOnly: ['GBP/USD', 'USD/MXN'],
      quoteIntervalSeconds: 10,
      intradayIntervalSeconds: 60,
    });
    const text = lines.join('\n');

    expect(text).toContain(
      'Símbolos seguidos: 5 (1 favorito, 2 posiciones abiertas, 1 con alerta activa y 0 ETF irlandeses',
    );
    expect(text).toContain('Pares de divisas solo con vela diaria');
    expect(text).toContain('GBP/USD, USD/MXN');
  });

  it('lista los instrumentos de los que solo se carga el histórico y no los cuenta como seguidos', () => {
    const config = parseWorkerConfig({ ...base, TRACK_IRISH_ETFS: 'false' });
    const tracking = {
      symbols: ['AAPL'],
      favorites: [],
      positions: [],
      alerts: [],
      dailyOnly: [],
      quoteIntervalSeconds: 10,
      intradayIntervalSeconds: 60,
    };

    const without = buildStartupSummary(config, base, tracking).lines.join('\n');
    const withHistory = buildStartupSummary(config, base, {
      ...tracking,
      historyOnly: ['KO', 'DIS'],
    }).lines.join('\n');

    expect(without).not.toContain('operaciones pasadas');
    expect(withHistory).toContain(
      'Histórico diario de operaciones pasadas (una sola carga, sin seguimiento): KO, DIS',
    );
    expect(withHistory).toContain('Símbolos seguidos: 1 (');
  });

  it('con un proveedor real los pares solo diarios suman su crédito a la estimación', () => {
    const env = { ...base, MARKET_DATA_PROVIDER: 'live', TWELVE_DATA_API_KEY: 'x' };
    const config = parseWorkerConfig(env);
    const tracking = {
      symbols: config.trackedSymbols,
      favorites: [],
      positions: [],
      alerts: [],
      quoteIntervalSeconds: 900,
      intradayIntervalSeconds: 3600,
    };

    const plain = buildStartupSummary(config, env, { ...tracking, dailyOnly: [] }).lines.join('\n');
    const pairs = buildStartupSummary(config, env, {
      ...tracking,
      dailyOnly: ['USD/MXN', 'GBP/USD'],
    }).lines.join('\n');

    expect(plain).toContain('638 de 800');
    expect(pairs).toContain('640 de 800');
  });
});
