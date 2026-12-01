-- AlterTable
ALTER TABLE "instruments" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "quotes_latest" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;
