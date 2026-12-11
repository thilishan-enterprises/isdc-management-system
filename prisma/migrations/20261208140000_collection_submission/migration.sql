BEGIN;

CREATE TABLE "CollectionSubmission" (
  "id" TEXT NOT NULL,
  "enteredByUserId" TEXT NOT NULL,
  "requestKey" VARCHAR(36) NOT NULL,
  "requestDigest" VARCHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CollectionSubmission_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CollectionSubmission_requestDigest_check" CHECK ("requestDigest" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "CollectionSubmission_enteredByUserId_requestKey_key"
  ON "CollectionSubmission"("enteredByUserId", "requestKey");
CREATE INDEX "CollectionSubmission_createdAt_idx"
  ON "CollectionSubmission"("createdAt");

ALTER TABLE "CollectionBatch" ADD COLUMN "submissionId" TEXT;
CREATE INDEX "CollectionBatch_submissionId_idx" ON "CollectionBatch"("submissionId");
ALTER TABLE "CollectionSubmission" ADD CONSTRAINT "CollectionSubmission_enteredByUserId_fkey"
  FOREIGN KEY ("enteredByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CollectionBatch" ADD CONSTRAINT "CollectionBatch_submissionId_fkey"
  FOREIGN KEY ("submissionId") REFERENCES "CollectionSubmission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION public.reject_collection_submission_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Collection submission identity is immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "CollectionSubmission_immutable"
BEFORE UPDATE OR DELETE ON "CollectionSubmission"
FOR EACH ROW EXECUTE FUNCTION public.reject_collection_submission_mutation();

COMMIT;
