-- CreateEnum
CREATE TYPE "news_category" AS ENUM ('general', 'crypto', 'forex', 'merger', 'company');

-- CreateEnum
CREATE TYPE "news_state" AS ENUM ('pending', 'loading', 'ready', 'unavailable', 'error');

-- CreateTable
CREATE TABLE "news_articles" (
    "id" SERIAL NOT NULL,
    "provider_id" INTEGER NOT NULL,
    "category" "news_category" NOT NULL,
    "headline" TEXT NOT NULL,
    "summary" TEXT,
    "source" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "news_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "news_instruments" (
    "instrument_id" INTEGER NOT NULL,
    "article_id" INTEGER NOT NULL,

    CONSTRAINT "news_instruments_pkey" PRIMARY KEY ("instrument_id","article_id")
);

-- CreateTable
CREATE TABLE "news_feeds" (
    "category" "news_category" NOT NULL,
    "status" "news_state" NOT NULL DEFAULT 'pending',
    "message" TEXT,
    "fetched_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "news_feeds_pkey" PRIMARY KEY ("category")
);

-- CreateTable
CREATE TABLE "news_status" (
    "instrument_id" INTEGER NOT NULL,
    "status" "news_state" NOT NULL DEFAULT 'pending',
    "message" TEXT,
    "requested_at" TIMESTAMPTZ(3),
    "fetched_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "news_status_pkey" PRIMARY KEY ("instrument_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "news_articles_provider_id_key" ON "news_articles"("provider_id");

-- CreateIndex
CREATE INDEX "news_articles_category_published_at_id_idx" ON "news_articles"("category", "published_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "news_articles_published_at_id_idx" ON "news_articles"("published_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "news_instruments_article_id_idx" ON "news_instruments"("article_id");

-- AddForeignKey
ALTER TABLE "news_instruments" ADD CONSTRAINT "news_instruments_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "news_instruments" ADD CONSTRAINT "news_instruments_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "news_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "news_status" ADD CONSTRAINT "news_status_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- CHECK a mano (Prisma no sabe expresarlos). Garantizan en la BD lo que el worker ya limpia y valida,
-- para que una noticia mal formada no pueda entrar ni por un INSERT directo. Prisma no los ve como
-- deriva.
--
-- "Con contenido" es `~ '\S'` (al menos un carácter que no sea espacio, tabulación o salto de línea):
-- un texto de solo espacios cuenta como vacío. Los CHECK que pueden dar NULL (`summary`) lo contemplan
-- de forma explícita, porque un CHECK que da NULL se APRUEBA.
-- ---------------------------------------------------------------------------

-- El ID de Finnhub es positivo.
ALTER TABLE "news_articles" ADD CONSTRAINT "news_articles_provider_id_check"
    CHECK ("provider_id" > 0);

-- Titular, medio y enlace nunca vacíos.
ALTER TABLE "news_articles" ADD CONSTRAINT "news_articles_headline_check"
    CHECK ("headline" ~ '\S');

ALTER TABLE "news_articles" ADD CONSTRAINT "news_articles_source_check"
    CHECK ("source" ~ '\S');

ALTER TABLE "news_articles" ADD CONSTRAINT "news_articles_url_check"
    CHECK ("url" ~ '\S' AND "url" ~* '^https?://\S');

-- Resumen: nulo, o con contenido y de 280 caracteres como máximo (`NEWS_SUMMARY_MAX_LENGTH`).
ALTER TABLE "news_articles" ADD CONSTRAINT "news_articles_summary_check"
    CHECK ("summary" IS NULL OR ("summary" ~ '\S' AND char_length("summary") <= 280));

-- `company` es la categoría de las noticias de un valor: no es un feed que se descargue.
ALTER TABLE "news_feeds" ADD CONSTRAINT "news_feeds_category_check"
    CHECK ("category" <> 'company');
