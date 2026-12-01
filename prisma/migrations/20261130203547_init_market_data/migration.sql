-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "timescaledb";

-- CreateEnum
CREATE TYPE "instrument_type" AS ENUM ('stock', 'index', 'etf', 'forex', 'crypto', 'commodity', 'bond');

-- CreateTable
CREATE TABLE "instruments" (
    "id" SERIAL NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "exchange" TEXT NOT NULL,
    "mic_code" TEXT,
    "type" "instrument_type" NOT NULL,
    "currency" TEXT NOT NULL,
    "country" TEXT,
    "sector" TEXT,
    "industry" TEXT,
    "isin" TEXT,
    "provider_symbol" TEXT,
    "is_tracked" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "instruments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candles_1m" (
    "instrument_id" INTEGER NOT NULL,
    "time" TIMESTAMPTZ(3) NOT NULL,
    "open" DOUBLE PRECISION NOT NULL,
    "high" DOUBLE PRECISION NOT NULL,
    "low" DOUBLE PRECISION NOT NULL,
    "close" DOUBLE PRECISION NOT NULL,
    "volume" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "candles_1m_pkey" PRIMARY KEY ("instrument_id","time")
);

-- CreateTable
CREATE TABLE "candles_1d" (
    "instrument_id" INTEGER NOT NULL,
    "time" TIMESTAMPTZ(3) NOT NULL,
    "open" DOUBLE PRECISION NOT NULL,
    "high" DOUBLE PRECISION NOT NULL,
    "low" DOUBLE PRECISION NOT NULL,
    "close" DOUBLE PRECISION NOT NULL,
    "volume" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "candles_1d_pkey" PRIMARY KEY ("instrument_id","time")
);

-- CreateTable
CREATE TABLE "quotes_latest" (
    "instrument_id" INTEGER NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "change" DOUBLE PRECISION NOT NULL,
    "change_percent" DOUBLE PRECISION NOT NULL,
    "volume" DOUBLE PRECISION NOT NULL,
    "previous_close" DOUBLE PRECISION NOT NULL,
    "day_high" DOUBLE PRECISION NOT NULL,
    "day_low" DOUBLE PRECISION NOT NULL,
    "quoted_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quotes_latest_pkey" PRIMARY KEY ("instrument_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "instruments_symbol_key" ON "instruments"("symbol");

-- CreateIndex
CREATE INDEX "instruments_symbol_trgm_idx" ON "instruments" USING GIN ("symbol" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "instruments_name_trgm_idx" ON "instruments" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "instruments_is_tracked_idx" ON "instruments"("is_tracked");

-- AddForeignKey
ALTER TABLE "candles_1m" ADD CONSTRAINT "candles_1m_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candles_1d" ADD CONSTRAINT "candles_1d_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes_latest" ADD CONSTRAINT "quotes_latest_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- TimescaleDB (a mano: Prisma no sabe expresar hypertables)
--
-- Convierte las tablas de velas en hypertables particionadas por `time`:
--   * candles_1m: chunks de 1 día (alto volumen: ~390 velas por símbolo y sesión).
--   * candles_1d: chunks de 365 días (volumen bajo: 1 vela por símbolo y día).
--
-- `create_default_indexes => false` es IMPORTANTE: por defecto TimescaleDB crearía un índice
-- `<tabla>_time_idx` sobre `time DESC` que no existe en schema.prisma. Prisma lo vería como deriva
-- y generaría una migración para borrarlo en cada `prisma migrate dev`. La clave primaria
-- `(instrument_id, time)` ya cubre las consultas por instrumento y rango de tiempo, y satisface la
-- regla de TimescaleDB de que todo índice único incluya la columna de partición (`time`).
--
-- No se crean agregados continuos: los intervalos 5m-4h, 1S y 1M se calculan con `time_bucket`
-- al consultar (ver docs/PLAN.md, sección 3.3).
-- ---------------------------------------------------------------------------
SELECT create_hypertable('candles_1m', by_range('time', INTERVAL '1 day'), create_default_indexes => false);

SELECT create_hypertable('candles_1d', by_range('time', INTERVAL '365 days'), create_default_indexes => false);
