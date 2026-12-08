import { NOTIFICATIONS_MAX_LIMIT } from '@invertir/shared';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { createValidationPipe } from '../../app.setup';
import { validateQuery } from '../../instruments/dto/validate-query.test-utils';
import { MARK_READ_MAX_IDS, MarkReadDto } from './mark-read.dto';
import { NotificationsQueryDto } from './notifications-query.dto';

describe('NotificationsQueryDto', () => {
  it('sin parámetros es válido', async () => {
    expect(await validateQuery(NotificationsQueryDto, {})).toMatchObject({ ok: true });
  });

  it('convierte unread y limit', async () => {
    expect(await validateQuery(NotificationsQueryDto, { unread: 'true', limit: '10' })).toEqual({
      ok: true,
      value: expect.objectContaining({ unread: true, limit: 10 }),
    });
    expect(await validateQuery(NotificationsQueryDto, { unread: 'false' })).toEqual({
      ok: true,
      value: expect.objectContaining({ unread: false }),
    });
  });

  it.each(['1', '0', 'yes', 'TRUE', ''])('rechaza unread="%s"', async (unread) => {
    expect(await validateQuery(NotificationsQueryDto, { unread })).toEqual({
      ok: false,
      messages: ['unread debe ser true o false'],
    });
  });

  it.each(['0', '-1', '1.5', 'abc', `${NOTIFICATIONS_MAX_LIMIT + 1}`, ''])(
    'rechaza limit="%s"',
    async (limit) => {
      expect(await validateQuery(NotificationsQueryDto, { limit })).toEqual({
        ok: false,
        messages: [`limit debe ser un número entero entre 1 y ${NOTIFICATIONS_MAX_LIMIT}`],
      });
    },
  );

  it('acota la longitud del cursor', async () => {
    expect(await validateQuery(NotificationsQueryDto, { cursor: 'x'.repeat(201) })).toEqual({
      ok: false,
      messages: ['cursor no es válido'],
    });
  });
});

describe('MarkReadDto', () => {
  const pipe = createValidationPipe();
  const run = (body: unknown) =>
    pipe.transform(body, { type: 'body', metatype: MarkReadDto }) as Promise<MarkReadDto>;
  const messages = async (body: unknown): Promise<string[]> => {
    try {
      await run(body);
    } catch (error) {
      if (error instanceof BadRequestException) {
        return (error.getResponse() as { message: string[] }).message;
      }
      throw error;
    }
    throw new Error('Se esperaba un 400');
  };

  it('sin ids, con ids vacío o con una lista válida', async () => {
    expect((await run({})).ids).toBeUndefined();
    expect((await run({ ids: [] })).ids).toEqual([]);
    expect((await run({ ids: [1, 2, 3] })).ids).toEqual([1, 2, 3]);
  });

  it.each([[[0]], [[-1]], [[1.5]], [['1']], [[null]], [[Number.NaN]]])(
    'rechaza ids %j',
    async (ids) => {
      expect((await messages({ ids })).join(' ')).toContain(
        'cada id debe ser un número entero mayor que cero',
      );
    },
  );

  it('rechaza ids que no es una lista, repetidos o demasiados', async () => {
    expect(await messages({ ids: 'todos' })).toContain('ids debe ser una lista de identificadores');
    expect(await messages({ ids: [1, 1] })).toContain('ids no puede repetir identificadores');
    expect(
      await messages({ ids: Array.from({ length: MARK_READ_MAX_IDS + 1 }, (_unused, i) => i + 1) }),
    ).toContain(`ids admite como máximo ${MARK_READ_MAX_IDS} identificadores`);
  });

  it('admite exactamente el máximo de ids', async () => {
    const ids = Array.from({ length: MARK_READ_MAX_IDS }, (_unused, i) => i + 1);
    expect((await run({ ids })).ids).toHaveLength(MARK_READ_MAX_IDS);
  });

  it('rechaza campos desconocidos', async () => {
    expect((await messages({ todos: true })).join(' ')).toContain('todos');
  });
});
