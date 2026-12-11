BEGIN;

-- Historical customer and sale-area text is left untouched. The registry stores
-- only areas created or selected through current authorized workflows.
CREATE TABLE "CollectionArea" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "normalizedName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CollectionArea_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CollectionArea_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 150),
  CONSTRAINT "CollectionArea_normalizedName_check" CHECK (length(btrim("normalizedName")) BETWEEN 1 AND 150)
);

CREATE UNIQUE INDEX "CollectionArea_normalizedName_key" ON "CollectionArea"("normalizedName");
CREATE INDEX "CollectionArea_name_idx" ON "CollectionArea"("name");

COMMIT;
