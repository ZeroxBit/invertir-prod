import { describe, expect, it } from 'vitest';

import {
  WORKER_HEARTBEAT_KEY,
  WORKER_HEARTBEAT_MAX_AGE_MS,
  classifyHeartbeat,
  parseHeartbeat,
} from './worker-heartbeat';

const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe('constantes del latido (las del worker)', () => {
  it('la clave y la antigüedad máxima son las de apps/worker/src/constants.ts', () => {
    expect(WORKER_HEARTBEAT_KEY).toBe('worker:heartbeat');
    expect(WORKER_HEARTBEAT_MAX_AGE_MS).toBe(120 * 1000);
  });
});

describe('parseHeartbeat', () => {
  it.each([
    '2026-12-09T12:00:00.000Z',
    '2026-12-09T12:00:00Z',
    '2026-12-09T12:00:00.5Z',
    '2024-02-29T23:59:59.999Z',
  ])('acepta la fecha ISO en UTC %s', (value) => {
    expect(parseHeartbeat(value)).toBe(Date.parse(value));
  });

  it.each([
    '',
    ' ',
    'basura',
    '5',
    '1765281600000',
    '2026-12-09',
    '2026-12-09 12:00:00',
    '2026-12-09T12:00:00',
    '2026-12-09T12:00:00+01:00',
    '2026-13-09T12:00:00.000Z',
    '2026-12-09T25:00:00.000Z',
    '2026-02-31T12:00:00.000Z',
    '2025-02-29T12:00:00.000Z',
    '2026-12-09T12:00:00.000Z basura',
    '{"time":"2026-12-09T12:00:00.000Z"}',
  ])('rechaza %j', (value) => {
    expect(parseHeartbeat(value)).toBeNull();
  });
});

describe('classifyHeartbeat', () => {
  it('up: un latido reciente, con la fecha leída en ISO', () => {
    expect(classifyHeartbeat(ago(10_000), NOW)).toEqual({
      status: 'up',
      lastHeartbeat: ago(10_000),
    });
    expect(classifyHeartbeat(ago(0), NOW).status).toBe('up');
  });

  it('up hasta los 120 s exactos; down al pasarse', () => {
    expect(classifyHeartbeat(ago(WORKER_HEARTBEAT_MAX_AGE_MS), NOW).status).toBe('up');
    expect(classifyHeartbeat(ago(WORKER_HEARTBEAT_MAX_AGE_MS + 1), NOW)).toEqual({
      status: 'down',
      lastHeartbeat: ago(WORKER_HEARTBEAT_MAX_AGE_MS + 1),
    });
  });

  it('down sin clave: sin fecha', () => {
    expect(classifyHeartbeat(null, NOW)).toEqual({ status: 'down', lastHeartbeat: null });
  });

  it('down con un valor que no es una fecha: sin fecha', () => {
    for (const value of ['basura', '', '5', '2026-02-31T12:00:00.000Z']) {
      expect(classifyHeartbeat(value, NOW)).toEqual({ status: 'down', lastHeartbeat: null });
    }
  });

  it('un latido un poco adelantado (reloj) sigue siendo up; uno muy del futuro no es creíble', () => {
    expect(classifyHeartbeat(ago(-5_000), NOW).status).toBe('up');
    expect(classifyHeartbeat(ago(-WORKER_HEARTBEAT_MAX_AGE_MS), NOW).status).toBe('up');
    expect(classifyHeartbeat(ago(-WORKER_HEARTBEAT_MAX_AGE_MS - 1), NOW).status).toBe('down');
    expect(classifyHeartbeat('2099-01-01T00:00:00.000Z', NOW).status).toBe('down');
  });

  it('normaliza la fecha a ISO con milisegundos', () => {
    expect(classifyHeartbeat('2026-12-09T11:59:30Z', NOW)).toEqual({
      status: 'up',
      lastHeartbeat: '2026-12-09T11:59:30.000Z',
    });
  });
});
