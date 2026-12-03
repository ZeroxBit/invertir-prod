-- CreateTable
CREATE TABLE "favorites" (
    "instrument_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favorites_pkey" PRIMARY KEY ("instrument_id")
);

-- CreateIndex
CREATE INDEX "favorites_position_idx" ON "favorites"("position");

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
