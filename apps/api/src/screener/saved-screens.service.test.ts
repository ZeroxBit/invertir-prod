import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { SAVED_SCREENS_MAX } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SavedScreenRecord, SavedScreensRepository } from './saved-screens.repository';
import {
  DUPLICATE_NAME_ERROR,
  LIMIT_REACHED_ERROR,
  SavedScreensService,
  compareSavedScreens,
  notFoundError,
  toSavedScreen,
} from './saved-screens.service';

const record = (id: number, name: string, params = ''): SavedScreenRecord => ({
  id,
  name,
  params,
  createdAt: new Date('2026-12-09T10:00:00.000Z'),
  updatedAt: new Date('2026-12-09T11:30:00.000Z'),
});

describe('SavedScreensService', () => {
  const repository = {
    list: vi.fn<SavedScreensRepository['list']>(),
    create: vi.fn<SavedScreensRepository['create']>(),
    update: vi.fn<SavedScreensRepository['update']>(),
    remove: vi.fn<SavedScreensRepository['remove']>(),
  };
  let service: SavedScreensService;

  beforeEach(() => {
    vi.resetAllMocks();
    service = new SavedScreensService(repository as unknown as SavedScreensRepository);
  });

  it('el mensaje de duplicado es el acordado', () => {
    expect(DUPLICATE_NAME_ERROR).toBe('Ya hay un filtro guardado con ese nombre.');
  });

  describe('list', () => {
    it('ordena por nombre sin distinguir mayúsculas ni acentos', async () => {
      repository.list.mockResolvedValue([
        record(1, 'zeta'),
        record(2, 'Álamo'),
        record(3, 'alfa'),
        record(4, 'Beta'),
        record(5, 'Ñandú'),
        record(6, 'Omega'),
      ]);
      const names = (await service.list()).map((screen) => screen.name);
      expect(names).toEqual(['Álamo', 'alfa', 'Beta', 'Ñandú', 'Omega', 'zeta']);
    });

    it('a igualdad de nombre sin mayúsculas, primero la mayúscula... y por id si son idénticos', () => {
      expect(compareSavedScreens(record(2, 'abc'), record(1, 'abc'))).toBeGreaterThan(0);
      expect(compareSavedScreens(record(1, 'abc'), record(2, 'abc'))).toBeLessThan(0);
      expect(compareSavedScreens(record(1, 'ABC'), record(2, 'abc'))).not.toBe(0);
    });

    it('sin filtros, lista vacía', async () => {
      repository.list.mockResolvedValue([]);
      expect(await service.list()).toEqual([]);
    });

    it('da la forma del contrato, con las fechas en ISO 8601', async () => {
      repository.list.mockResolvedValue([record(7, 'Baratas', 'pe_max=15')]);
      expect(await service.list()).toEqual([
        {
          id: 7,
          name: 'Baratas',
          params: 'pe_max=15',
          createdAt: '2026-12-09T10:00:00.000Z',
          updatedAt: '2026-12-09T11:30:00.000Z',
        },
      ]);
    });
  });

  describe('create', () => {
    it('guarda con el tope de SAVED_SCREENS_MAX y devuelve el filtro', async () => {
      repository.create.mockResolvedValue({ kind: 'created', record: record(3, 'Nuevo') });
      expect(await service.create({ name: 'Nuevo', params: '' })).toEqual(
        toSavedScreen(record(3, 'Nuevo')),
      );
      expect(repository.create).toHaveBeenCalledWith(
        { name: 'Nuevo', params: '' },
        SAVED_SCREENS_MAX,
      );
      expect(SAVED_SCREENS_MAX).toBe(20);
    });

    it('409 con el nombre repetido', async () => {
      repository.create.mockResolvedValue({ kind: 'duplicate' });
      await expect(service.create({ name: 'X', params: '' })).rejects.toThrow(
        new ConflictException(DUPLICATE_NAME_ERROR),
      );
    });

    it('422 (no 409) con el tope alcanzado, para distinguirlo del nombre repetido por el código', async () => {
      repository.create.mockResolvedValue({ kind: 'limit' });
      const error = await service.create({ name: 'X', params: '' }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error).not.toBeInstanceOf(ConflictException);
      expect((error as UnprocessableEntityException).getStatus()).toBe(422);
      expect((error as UnprocessableEntityException).message).toBe(LIMIT_REACHED_ERROR);
      expect(LIMIT_REACHED_ERROR).toBe(
        'Ya tienes 20 filtros guardados, el máximo. Borra alguno para guardar otro.',
      );
    });
  });

  describe('update', () => {
    it('devuelve el filtro cambiado', async () => {
      repository.update.mockResolvedValue({ kind: 'updated', record: record(3, 'Otro') });
      expect((await service.update(3, { name: 'Otro' })).name).toBe('Otro');
      expect(repository.update).toHaveBeenCalledWith(3, { name: 'Otro' });
    });

    it('404 si no existe', async () => {
      repository.update.mockResolvedValue({ kind: 'not_found' });
      await expect(service.update(9, { name: 'X' })).rejects.toThrow(
        new NotFoundException(notFoundError(9)),
      );
      expect(notFoundError(9)).toBe('No existe el filtro guardado 9');
    });

    it('409 si el nombre ya lo tiene otro', async () => {
      repository.update.mockResolvedValue({ kind: 'duplicate' });
      await expect(service.update(3, { name: 'X' })).rejects.toThrow(
        new ConflictException(DUPLICATE_NAME_ERROR),
      );
    });
  });

  describe('remove', () => {
    it('borra', async () => {
      repository.remove.mockResolvedValue(true);
      await expect(service.remove(3)).resolves.toBeUndefined();
      expect(repository.remove).toHaveBeenCalledWith(3);
    });

    it('404 si no existe', async () => {
      repository.remove.mockResolvedValue(false);
      await expect(service.remove(3)).rejects.toThrow(new NotFoundException(notFoundError(3)));
    });
  });
});
