import { BadRequestException, Logger, NotFoundException, type ArgumentsHost } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AllExceptionsFilter,
  DATABASE_UNAVAILABLE_MESSAGE,
  INTERNAL_ERROR_MESSAGE,
  isDatabaseUnavailable,
} from './all-exceptions.filter';

const CLIENT_VERSION = '6.19.3';

const requestError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError(`Error ${code}`, {
    code,
    clientVersion: CLIENT_VERSION,
  });

/** Ejecuta el filtro con una respuesta simulada y devuelve lo que habría contestado. */
function respond(exception: unknown): { status: number; body: unknown } {
  const reply = vi.fn();
  const adapter = { reply, isHeadersSent: () => false };
  const filter = new AllExceptionsFilter(adapter as never);
  const host = {
    getType: () => 'http',
    getArgByIndex: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({}), getResponse: () => ({}) }),
  } as unknown as ArgumentsHost;

  filter.catch(exception, host);

  const [, body, status] = reply.mock.calls[0] as [unknown, unknown, number];
  return { status, body };
}

describe('isDatabaseUnavailable', () => {
  it.each(['P1001', 'P1002', 'P1008', 'P1017', 'P2024'])(
    'reconoce el código %s de Prisma como base de datos no disponible',
    (code) => {
      expect(isDatabaseUnavailable(requestError(code))).toBe(true);
    },
  );

  it('reconoce el error de inicialización de Prisma', () => {
    const error = new Prisma.PrismaClientInitializationError(
      "Can't reach database server",
      CLIENT_VERSION,
      'P1001',
    );

    expect(isDatabaseUnavailable(error)).toBe(true);
  });

  it.each(['P2002', 'P2010', 'P2025', 'P1000'])(
    'no confunde el código %s (un fallo de la consulta) con una BD caída',
    (code) => {
      expect(isDatabaseUnavailable(requestError(code))).toBe(false);
    },
  );

  it('no reconoce otros errores', () => {
    expect(isDatabaseUnavailable(new Error('P1001'))).toBe(false);
    expect(isDatabaseUnavailable(undefined)).toBe(false);
    expect(isDatabaseUnavailable('P1001')).toBe(false);
  });
});

describe('AllExceptionsFilter', () => {
  let logError: ReturnType<typeof vi.spyOn>;
  let logWarn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // Sin escribir en la consola, y para poder comprobar lo que se registra.
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    logWarn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['P1001', 'P1002', 'P1008', 'P1017', 'P2024'])(
    'responde 503 con el cuerpo de Nest si Prisma falla con %s',
    (code) => {
      expect(respond(requestError(code))).toEqual({
        status: 503,
        body: {
          statusCode: 503,
          message: 'La base de datos no está disponible',
          error: 'Service Unavailable',
        },
      });
    },
  );

  it('responde 503 con un PrismaClientInitializationError', () => {
    const error = new Prisma.PrismaClientInitializationError('boom', CLIENT_VERSION, 'P1001');

    expect(respond(error)).toMatchObject({
      status: 503,
      body: { message: DATABASE_UNAVAILABLE_MESSAGE },
    });
  });

  it('no filtra la dirección ni las credenciales de la base de datos en el 503', () => {
    const error = new Prisma.PrismaClientInitializationError(
      "Can't reach database server at `usuario:clave@db.interno:5432`",
      CLIENT_VERSION,
      'P1001',
    );

    expect(JSON.stringify(respond(error).body)).not.toMatch(/clave|db\.interno/);
  });

  it('el 503 solo escribe un aviso en el log (sin traza) y no un error', () => {
    respond(requestError('P1001'));

    expect(logWarn).toHaveBeenCalledTimes(1);
    expect(logError).not.toHaveBeenCalled();
  });

  it('responde 500 genérico, sin detalles internos, ante un error inesperado', () => {
    const response = respond(new Error('SELECT * FROM secreto falló en /home/usuario/app.ts:12'));

    expect(response).toEqual({
      status: 500,
      body: {
        statusCode: 500,
        message: INTERNAL_ERROR_MESSAGE,
        error: 'Internal Server Error',
      },
    });
    expect(JSON.stringify(response.body)).not.toMatch(/secreto|home|app\.ts/);
    // El detalle y la traza sí van al log.
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining('secreto'),
      expect.stringContaining('app.ts'),
    );
  });

  it('responde 500 genérico con un fallo de consulta de Prisma que no es de conexión', () => {
    expect(respond(requestError('P2010'))).toMatchObject({
      status: 500,
      body: { message: INTERNAL_ERROR_MESSAGE },
    });
  });

  it('responde 500 también si lo lanzado no es un Error', () => {
    expect(respond('texto suelto')).toMatchObject({ status: 500 });
    expect(respond(undefined)).toMatchObject({ status: 500 });
  });

  it('no cambia las HttpException', () => {
    expect(respond(new NotFoundException('No existe el instrumento NOPE'))).toEqual({
      status: 404,
      body: { statusCode: 404, message: 'No existe el instrumento NOPE', error: 'Not Found' },
    });
    expect(respond(new BadRequestException(['q es obligatorio']))).toEqual({
      status: 400,
      body: { statusCode: 400, message: ['q es obligatorio'], error: 'Bad Request' },
    });
  });

  it('conserva el código 4xx de los errores de los middlewares de Express', () => {
    const error = Object.assign(new Error('Failed to decode param'), {
      status: 400,
      statusCode: 400,
    });

    expect(respond(error).status).toBe(400);
  });
});
