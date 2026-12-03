import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import { FAVORITES_LOCK_KEY, FavoritesRepository, toFavoriteRow } from './favorites.repository';
import type { FavoriteSqlRow } from './favorites.types';

const ADDED_AT = new Date('2026-12-01T09:30:00.000Z');

const sqlRow = (overrides: Partial<FavoriteSqlRow> = {}): FavoriteSqlRow => ({
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
  micCode: 'XNGS',
  price: 190.5,
  change: 1.5,
  changePercent: 0.79,
  volume: 52_000_000,
  previousClose: 189,
  dayHigh: 191.2,
  dayLow: 188.7,
  quotedAt: new Date('2026-12-02T09:59:00.000Z'),
  closes: [188, 189, 190.5],
  position: 2,
  addedAt: ADDED_AT,
  ...overrides,
});

/** Convierte la llamada de una plantilla etiquetada (o un `Prisma.Sql`) en su SQL aplanado. */
function sqlOf(call: unknown[]): Prisma.Sql {
  const [first, ...values] = call;
  // Una plantilla etiquetada llega como [strings, ...valores]; una consulta ya montada, como un `Sql`.
  return Array.isArray(first)
    ? Prisma.sql(first as unknown as TemplateStringsArray, ...(values as unknown[]))
    : (first as Prisma.Sql);
}
const flat = (sql: Prisma.Sql) => sql.text.replace(/\s+/g, ' ').trim();

describe('FavoritesRepository', () => {
  const order: string[] = [];
  const tx = {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    favorite: { findUnique: vi.fn(), create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    instrument: { findUnique: vi.fn() },
  };
  let repository: FavoritesRepository;

  /** Fija lo que devuelve la siguiente `$queryRaw` de la transacción, sin perder el registro del orden. */
  const setQuery = (value: unknown) =>
    tx.$queryRaw.mockImplementation(() => {
      order.push('queryRaw');
      return Promise.resolve(value);
    });

  beforeEach(() => {
    order.length = 0;
    tx.$executeRaw.mockReset().mockImplementation(() => {
      order.push('executeRaw');
      return Promise.resolve(0);
    });
    tx.$queryRaw.mockReset().mockImplementation(() => {
      order.push('queryRaw');
      return Promise.resolve([]);
    });
    tx.favorite.findUnique.mockReset().mockImplementation(() => {
      order.push('findUnique');
      return Promise.resolve(null);
    });
    tx.favorite.create.mockReset().mockImplementation(() => {
      order.push('create');
      return Promise.resolve({});
    });
    prisma.$transaction
      .mockReset()
      .mockImplementation((work: (client: typeof tx) => Promise<unknown>) => work(tx));
    prisma.$queryRaw.mockReset().mockResolvedValue([]);
    prisma.instrument.findUnique.mockReset();
    repository = new FavoritesRepository(prisma as unknown as PrismaService);
  });

  describe('toFavoriteRow', () => {
    it('separa el instrumento, la cotización y los cierres, y conserva la posición y la fecha', () => {
      const row = toFavoriteRow(sqlRow());

      expect(row).toMatchObject({
        instrument: { symbol: 'AAPL', micCode: 'XNGS' },
        quote: { price: 190.5, changePercent: 0.79 },
        closes: [188, 189, 190.5],
        position: 2,
        addedAt: ADDED_AT,
      });
    });

    it('sin cotización ni velas: quote null y closes vacío', () => {
      const row = toFavoriteRow(sqlRow({ price: null, quotedAt: null, closes: null }));

      expect(row.quote).toBeNull();
      expect(row.closes).toEqual([]);
    });
  });

  describe('list y findFavorite', () => {
    it('usa la consulta común de la portada con la unión a favorites, ordenada por posición', async () => {
      await repository.list();

      const sql = flat(sqlOf(prisma.$queryRaw.mock.calls[0] as unknown[]));
      expect(sql).toContain('FROM instruments i JOIN favorites f ON f.instrument_id = i.id');
      expect(sql).toContain('LEFT JOIN quotes_latest q ON q.instrument_id = i.id');
      expect(sql).toContain('LEFT JOIN LATERAL (');
      expect(sql).toContain('f.position, f.created_at AS "addedAt",');
      expect(sql).toContain('WHERE TRUE ORDER BY f.position, f.created_at, i.id');
    });

    it('hace UNA sola consulta, con los cierres como parámetro', async () => {
      await repository.list();

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(sqlOf(prisma.$queryRaw.mock.calls[0] as unknown[]).values).toEqual([30]);
    });

    it('devuelve las filas convertidas, en el orden que da la consulta', async () => {
      prisma.$queryRaw.mockResolvedValue([sqlRow(), sqlRow({ symbol: 'MSFT', position: 3 })]);

      const rows = await repository.list();

      expect(rows.map((row) => [row.instrument.symbol, row.position])).toEqual([
        ['AAPL', 2],
        ['MSFT', 3],
      ]);
    });

    it('findFavorite filtra por el id del instrumento, como parámetro', async () => {
      prisma.$queryRaw.mockResolvedValue([sqlRow()]);

      const row = await repository.findFavorite(7);

      expect(row?.instrument.symbol).toBe('AAPL');
      const sql = sqlOf(prisma.$queryRaw.mock.calls[0] as unknown[]);
      expect(flat(sql)).toContain('WHERE i.id = $2');
      expect(sql.values).toEqual([30, 7]);
    });

    it('findFavorite devuelve null si ya no es favorito', async () => {
      await expect(repository.findFavorite(7)).resolves.toBeNull();
    });

    it('findInstrument pide solo lo necesario para validar', async () => {
      prisma.instrument.findUnique.mockResolvedValue({
        id: 1,
        symbol: 'AAPL',
        type: 'stock',
        isActive: true,
      });

      await repository.findInstrument('AAPL');

      expect(prisma.instrument.findUnique).toHaveBeenCalledWith({
        where: { symbol: 'AAPL' },
        select: { id: true, symbol: true, type: true, isActive: true },
      });
    });
  });

  describe('lock: toda escritura es una transacción que empieza tomando el lock de aviso', () => {
    it.each([
      ['add', () => repository.add(1, 30)],
      ['remove', () => repository.remove('AAPL')],
      ['reorder', () => repository.reorder([])],
    ] as const)('%s', async (_name, run) => {
      await run();

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const lock = sqlOf(tx.$executeRaw.mock.calls[0] as unknown[]);
      expect(flat(lock)).toBe('SELECT pg_advisory_xact_lock($1::bigint)');
      expect(lock.values).toEqual([FAVORITES_LOCK_KEY]);
      // El lock es lo PRIMERO que se hace dentro de la transacción.
      expect(order[0]).toBe('executeRaw');
    });

    it('con una espera máxima generosa, porque las escrituras simultáneas hacen cola', async () => {
      await repository.add(1, 30);

      expect(prisma.$transaction.mock.calls[0]?.[1]).toEqual({ maxWait: 10_000, timeout: 10_000 });
    });

    it('un error dentro de la transacción se propaga (se deshace y libera el lock)', async () => {
      tx.favorite.findUnique.mockRejectedValue(new Error('BD caída'));

      await expect(repository.add(1, 30)).rejects.toThrow('BD caída');
    });

    it('las lecturas (list, findFavorite) no toman el lock', async () => {
      await repository.list();
      await repository.findFavorite(1);

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('add', () => {
    it('si ya es favorito devuelve exists y no crea nada', async () => {
      tx.favorite.findUnique.mockResolvedValue({ instrumentId: 1 });

      await expect(repository.add(1, 30)).resolves.toBe('exists');

      expect(tx.favorite.create).not.toHaveBeenCalled();
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('con la tabla vacía lo añade en la posición 0', async () => {
      setQuery([{ total: 0, next: 0 }]);

      await expect(repository.add(5, 30)).resolves.toBe('added');

      expect(tx.favorite.create).toHaveBeenCalledWith({ data: { instrumentId: 5, position: 0 } });
    });

    it('la posición es la máxima + 1', async () => {
      setQuery([{ total: 4, next: 4 }]);

      await repository.add(5, 30);

      expect(tx.favorite.create).toHaveBeenCalledWith({ data: { instrumentId: 5, position: 4 } });
    });

    it('con 29 favoritos todavía deja añadir el 30', async () => {
      setQuery([{ total: 29, next: 29 }]);

      await expect(repository.add(5, 30)).resolves.toBe('added');
    });

    it('con 30 favoritos devuelve limit y no crea nada', async () => {
      setQuery([{ total: 30, next: 30 }]);

      await expect(repository.add(5, 30)).resolves.toBe('limit');

      expect(tx.favorite.create).not.toHaveBeenCalled();
    });

    it('el recuento y la posición salen de una sola consulta dentro del lock', async () => {
      setQuery([{ total: 2, next: 2 }]);

      await repository.add(5, 30);

      expect(order).toEqual(['executeRaw', 'findUnique', 'queryRaw', 'create']);
      const sql = flat(sqlOf(tx.$queryRaw.mock.calls[0] as unknown[]));
      expect(sql).toContain('count(*)::int AS total');
      expect(sql).toContain('COALESCE(max(position) + 1, 0)::int AS next');
    });
  });

  describe('remove', () => {
    it('si no era favorito devuelve false y no recompacta', async () => {
      tx.$executeRaw.mockResolvedValueOnce(0).mockResolvedValueOnce(0);

      await expect(repository.remove('AAPL')).resolves.toBe(false);

      // Solo el lock y el DELETE.
      expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    });

    it('si lo borra, devuelve true y recompacta las posiciones con row_number', async () => {
      tx.$executeRaw.mockResolvedValueOnce(0).mockResolvedValueOnce(1).mockResolvedValueOnce(3);

      await expect(repository.remove('AAPL')).resolves.toBe(true);

      expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
      const del = sqlOf(tx.$executeRaw.mock.calls[1] as unknown[]);
      expect(flat(del)).toBe(
        'DELETE FROM favorites WHERE instrument_id = (SELECT id FROM instruments WHERE symbol = $1)',
      );
      expect(del.values).toEqual(['AAPL']);
      const compact = flat(sqlOf(tx.$executeRaw.mock.calls[2] as unknown[]));
      expect(compact).toContain(
        'row_number() OVER (ORDER BY position, created_at, instrument_id) - 1',
      );
      expect(compact).toContain('f.position <> ranked.position');
    });
  });

  describe('reorder', () => {
    const current = [
      { id: 1, symbol: 'AAPL' },
      { id: 2, symbol: 'MSFT' },
      { id: 3, symbol: 'SPY' },
    ];

    it('si no es una permutación exacta devuelve el motivo y no actualiza nada', async () => {
      setQuery(current);

      const result = await repository.reorder(['AAPL', 'SPY']);

      expect(result).toMatchObject({ ok: false, message: expect.stringContaining('Faltan: MSFT') });
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1); // solo el lock
    });

    it('si el orden es el mismo, ok sin cambios y sin actualizar', async () => {
      setQuery(current);

      await expect(repository.reorder(['AAPL', 'MSFT', 'SPY'])).resolves.toEqual({
        ok: true,
        changed: false,
      });
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('si cambia, actualiza todas las posiciones en UNA sentencia con VALUES', async () => {
      setQuery(current);

      await expect(repository.reorder(['SPY', 'AAPL', 'MSFT'])).resolves.toEqual({
        ok: true,
        changed: true,
      });

      expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
      const update = sqlOf(tx.$executeRaw.mock.calls[1] as unknown[]);
      expect(flat(update)).toContain(
        'FROM (VALUES ($1::int, $2::int),($3::int, $4::int),($5::int, $6::int)) AS v(instrument_id, position)',
      );
      // [id, posición] de SPY, AAPL y MSFT.
      expect(update.values).toEqual([3, 0, 1, 1, 2, 2]);
    });

    it('lee la lista actual DENTRO del lock, para validar contra lo que hay en ese momento', async () => {
      setQuery(current);

      await repository.reorder(['AAPL', 'MSFT', 'SPY']);

      expect(order).toEqual(['executeRaw', 'queryRaw']);
    });

    it('sin favoritos y con una lista vacía es válido y no cambia nada', async () => {
      await expect(repository.reorder([])).resolves.toEqual({ ok: true, changed: false });
    });
  });
});
