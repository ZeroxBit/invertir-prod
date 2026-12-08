import { NOTIFICATIONS_DEFAULT_LIMIT } from '@invertir/shared';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeCursor } from '../common/cursor';
import { toNotificationItem } from './notifications.mapper';
import type { NotificationsRepository } from './notifications.repository';
import { INVALID_CURSOR_ERROR, NotificationsService } from './notifications.service';
import type { NotificationRecord } from './notifications.types';

const NOW = new Date('2026-04-01T12:00:00.000Z');

const data = {
  condition: { kind: 'price', direction: 'above', threshold: '200' },
  symbol: 'AAPL',
  name: 'Apple Inc.',
  currency: 'USD',
  value: 201,
  reference: null,
  price: 201,
  quotedAt: '2026-03-31T15:00:00.000Z',
};

const record = (id: number, overrides: Partial<NotificationRecord> = {}): NotificationRecord => ({
  id,
  alertId: null,
  data,
  simulated: false,
  createdAt: new Date('2026-03-31T15:00:01.000Z'),
  readAt: null,
  ...overrides,
});

describe('NotificationsService', () => {
  const list = vi.fn<NotificationsRepository['list']>();
  const countUnread = vi.fn<NotificationsRepository['countUnread']>();
  const markRead = vi.fn<NotificationsRepository['markRead']>();
  let service: NotificationsService;

  beforeEach(() => {
    list.mockReset().mockResolvedValue([]);
    countUnread.mockReset().mockResolvedValue(0);
    markRead.mockReset().mockResolvedValue(0);
    service = new NotificationsService(
      { list, countUnread, markRead } as unknown as NotificationsRepository,
      () => NOW,
    );
  });

  describe('list', () => {
    it('vacío: sin avisos, contador a cero y sin cursor', async () => {
      await expect(service.list({})).resolves.toEqual({
        items: [],
        unreadCount: 0,
        nextCursor: null,
      });
    });

    it('pide una página con un aviso de más para saber si hay otra, con el límite por defecto', async () => {
      await service.list({});
      expect(list).toHaveBeenCalledWith({
        unread: false,
        beforeId: undefined,
        take: NOTIFICATIONS_DEFAULT_LIMIT + 1,
      });
    });

    it('con otra página: recorta el aviso de más y da el cursor del último de la página', async () => {
      list.mockResolvedValue([record(30), record(29), record(28)]);
      countUnread.mockResolvedValue(3);

      const response = await service.list({ limit: 2 });

      expect(response.items.map((item) => item.id)).toEqual([30, 29]);
      expect(response.unreadCount).toBe(3);
      expect(response.nextCursor).toBe(encodeCursor({ i: 29 }));
    });

    it('con justo el límite de avisos no hay cursor', async () => {
      list.mockResolvedValue([record(30), record(29)]);
      expect((await service.list({ limit: 2 })).nextCursor).toBeNull();
    });

    it('el cursor de la página anterior pasa como "antes del id"', async () => {
      await service.list({ cursor: encodeCursor({ i: 29 }), unread: true, limit: 5 });
      expect(list).toHaveBeenCalledWith({ unread: true, beforeId: 29, take: 6 });
    });

    it.each([
      ['basura', 'esto-no-es-un-cursor!'],
      ['base64url que no es JSON', Buffer.from('hola').toString('base64url')],
      ['JSON de otra forma', encodeCursor({ d: '2026-03-01' })],
      ['un id texto', encodeCursor({ i: '5' })],
      ['un id cero', encodeCursor({ i: 0 })],
      ['un id negativo', encodeCursor({ i: -3 })],
      ['un id decimal', encodeCursor({ i: 1.5 })],
      ['un id enorme', encodeCursor({ i: 2 ** 60 })],
      ['un cursor vacío', ''],
    ])(
      'rechaza un cursor %s con un 400 y sin consultar la base de datos',
      async (_name, cursor) => {
        await expect(service.list({ cursor })).rejects.toThrow(BadRequestException);
        await expect(service.list({ cursor })).rejects.toThrow(INVALID_CURSOR_ERROR);
        expect(list).not.toHaveBeenCalled();
      },
    );

    it('el aviso sale con la forma del contrato', async () => {
      list.mockResolvedValue([
        record(7, { alertId: 2, simulated: true, readAt: new Date('2026-04-01T09:00:00.000Z') }),
      ]);
      const [item] = (await service.list({})).items;
      expect(item).toEqual({
        id: 7,
        alertId: 2,
        data,
        simulated: true,
        createdAt: '2026-03-31T15:00:01.000Z',
        readAt: '2026-04-01T09:00:00.000Z',
      });
    });
  });

  describe('markRead', () => {
    it('sin ids marca todos con la hora del reloj y devuelve el contador', async () => {
      countUnread.mockResolvedValue(0);
      await expect(service.markRead(undefined)).resolves.toEqual({ unreadCount: 0 });
      expect(markRead).toHaveBeenCalledWith(undefined, NOW);
    });

    it('con ids marca solo esos', async () => {
      countUnread.mockResolvedValue(4);
      await expect(service.markRead([1, 2])).resolves.toEqual({ unreadCount: 4 });
      expect(markRead).toHaveBeenCalledWith([1, 2], NOW);
    });

    it('con una lista vacía no marca ninguno (ni consulta) y devuelve el contador', async () => {
      countUnread.mockResolvedValue(6);
      await expect(service.markRead([])).resolves.toEqual({ unreadCount: 6 });
      expect(markRead).not.toHaveBeenCalled();
    });

    it('el contador se lee DESPUÉS de marcar', async () => {
      const order: string[] = [];
      markRead.mockImplementation(() => {
        order.push('mark');
        return Promise.resolve(2);
      });
      countUnread.mockImplementation(() => {
        order.push('count');
        return Promise.resolve(0);
      });
      await service.markRead([1]);
      expect(order).toEqual(['mark', 'count']);
    });
  });
});

describe('toNotificationItem', () => {
  it('devuelve la instantánea tal cual y las fechas en ISO', () => {
    expect(toNotificationItem(record(3))).toMatchObject({
      id: 3,
      alertId: null,
      data,
      readAt: null,
      createdAt: '2026-03-31T15:00:01.000Z',
    });
  });
});
