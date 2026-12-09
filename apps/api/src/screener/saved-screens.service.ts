import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { SAVED_SCREENS_MAX, type SavedScreen } from '@invertir/shared';

import type { SavedScreenChanges, SavedScreenData } from './saved-screen-input';
import { SavedScreensRepository, type SavedScreenRecord } from './saved-screens.repository';

/** Mensaje del 409 con un nombre que ya tiene otro filtro (sin distinguir mayúsculas). */
export const DUPLICATE_NAME_ERROR = 'Ya hay un filtro guardado con ese nombre.';

/**
 * Mensaje del 422 al superar el máximo de filtros guardados. Es un 422 y no un 409 para que quien
 * llama distinga el tope del nombre repetido por el código, no por el texto.
 */
export const LIMIT_REACHED_ERROR = `Ya tienes ${SAVED_SCREENS_MAX} filtros guardados, el máximo. Borra alguno para guardar otro.`;

/** Mensaje del 404 de un filtro que no existe. */
export const notFoundError = (id: number): string => `No existe el filtro guardado ${id}`;

const collator = new Intl.Collator('es', { sensitivity: 'base' });

/** Un filtro guardado en la forma del contrato. */
export function toSavedScreen(record: SavedScreenRecord): SavedScreen {
  return {
    id: record.id,
    name: record.name,
    params: record.params,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

/**
 * Orden por nombre: sin distinguir mayúsculas ni acentos (en español), y por `id` si empatan del
 * todo, para que sea estable.
 */
export function compareSavedScreens(a: SavedScreenRecord, b: SavedScreenRecord): number {
  return (
    collator.compare(a.name, b.name) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
    a.id - b.id
  );
}

/** Filtros guardados con nombre (sin usuario, como los favoritos). */
@Injectable()
export class SavedScreensService {
  constructor(private readonly repository: SavedScreensRepository) {}

  /** Los filtros guardados, ordenados por nombre. */
  async list(): Promise<SavedScreen[]> {
    const records = await this.repository.list();
    return records.sort(compareSavedScreens).map(toSavedScreen);
  }

  /**
   * Guarda un filtro.
   *
   * @throws {UnprocessableEntityException} (422) Si ya hay {@link SAVED_SCREENS_MAX} filtros guardados.
   * @throws {ConflictException} (409) Si el nombre ya existe.
   */
  async create(data: SavedScreenData): Promise<SavedScreen> {
    const outcome = await this.repository.create(data, SAVED_SCREENS_MAX);
    if (outcome.kind === 'limit') throw new UnprocessableEntityException(LIMIT_REACHED_ERROR);
    if (outcome.kind === 'duplicate') throw new ConflictException(DUPLICATE_NAME_ERROR);
    return toSavedScreen(outcome.record);
  }

  /**
   * Cambia el nombre y/o los parámetros de un filtro.
   *
   * @throws {NotFoundException} Si no existe.
   * @throws {ConflictException} Si el nombre ya lo tiene otro filtro.
   */
  async update(id: number, changes: SavedScreenChanges): Promise<SavedScreen> {
    const outcome = await this.repository.update(id, changes);
    if (outcome.kind === 'not_found') throw new NotFoundException(notFoundError(id));
    if (outcome.kind === 'duplicate') throw new ConflictException(DUPLICATE_NAME_ERROR);
    return toSavedScreen(outcome.record);
  }

  /** @throws {NotFoundException} Si no existe. */
  async remove(id: number): Promise<void> {
    if (!(await this.repository.remove(id))) throw new NotFoundException(notFoundError(id));
  }
}
