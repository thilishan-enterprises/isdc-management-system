BEGIN;
CREATE TYPE "CollectionKind" AS ENUM ('INDIVIDUAL', 'BATCH');
CREATE TYPE "CollectionMethod" AS ENUM ('CASH', 'BANK_TRANSFER');
ALTER TABLE "CollectionBatch"
  ADD COLUMN "kind" "CollectionKind",
  ADD COLUMN "requestKey" VARCHAR(36),
  ADD COLUMN "requestDigest" VARCHAR(64),
  ADD CONSTRAINT "CollectionBatch_recording_identity_check" CHECK (
    ("kind" IS NULL AND "requestKey" IS NULL AND "requestDigest" IS NULL)
    OR ("kind" IS NOT NULL AND "requestKey" IS NOT NULL AND "requestDigest" IS NOT NULL)
  );
CREATE UNIQUE INDEX "CollectionBatch_enteredByUserId_requestKey_key"
  ON "CollectionBatch" ("enteredByUserId", "requestKey");
ALTER TABLE "Payment" ADD COLUMN "method" "CollectionMethod";
COMMIT;
