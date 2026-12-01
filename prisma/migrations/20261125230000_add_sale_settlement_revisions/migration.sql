BEGIN;

CREATE TYPE "SaleSettlementRevisionStatus" AS ENUM ('DRAFT', 'APPROVED', 'DISCARDED');
CREATE TYPE "SaleSettlementCommandType" AS ENUM ('INITIALIZE', 'PROPOSE', 'APPROVE');

CREATE TABLE "SaleSettlementRevision" (
  "id" TEXT PRIMARY KEY,
  "settlementId" TEXT NOT NULL REFERENCES "SaleCancellationSettlement"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "revisionNumber" INTEGER NOT NULL,
  "predecessorId" TEXT REFERENCES "SaleSettlementRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "status" "SaleSettlementRevisionStatus" NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "advanceSnapshot" DECIMAL(12,2) NOT NULL,
  "postedSnapshot" DECIMAL(12,2) NOT NULL,
  "grossSnapshot" DECIMAL(12,2) NOT NULL,
  "financialEvidence" JSONB NOT NULL,
  "financialDigest" VARCHAR(64) NOT NULL,
  "capturedById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "proposedRetainedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "proposedReason" TEXT,
  "proposedReference" VARCHAR(200),
  "proposedById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "proposedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approvedRetainedAmount" DECIMAL(12,2),
  "approvedReason" TEXT,
  "approvedReference" VARCHAR(200),
  "approvedById" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "approvedAt" TIMESTAMP(3),
  "amendmentReason" TEXT,
  "amendmentRequestedById" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amendmentRequestedAt" TIMESTAMP(3),
  "discardReason" TEXT,
  "discardedById" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "discardedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SettlementRevision_snapshot_check" CHECK (
    "advanceSnapshot" >= 0 AND "postedSnapshot" >= 0
    AND "grossSnapshot" = "advanceSnapshot" + "postedSnapshot"
    AND "financialDigest" ~ '^[0-9a-f]{64}$'
    AND jsonb_typeof("financialEvidence") = 'object'
    AND COALESCE("financialEvidence"->'version' = '1'::jsonb, false)
    AND COALESCE(jsonb_typeof("financialEvidence"->'payments') = 'array', false)
  ),
  CONSTRAINT "SettlementRevision_proposal_check" CHECK (
    "proposedRetainedAmount" BETWEEN 0 AND "grossSnapshot"
    AND ("proposedRetainedAmount" = 0 OR (
      COALESCE(btrim("proposedReason"), '') <> '' AND COALESCE(btrim("proposedReference"), '') <> ''
    ))
  ),
  CONSTRAINT "SettlementRevision_approval_check" CHECK (
    ("status" = 'APPROVED' AND "approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL
      AND "approvedRetainedAmount" IS NOT DISTINCT FROM "proposedRetainedAmount"
      AND "approvedReason" IS NOT DISTINCT FROM "proposedReason"
      AND "approvedReference" IS NOT DISTINCT FROM "proposedReference")
    OR ("status" <> 'APPROVED' AND "approvedById" IS NULL AND "approvedAt" IS NULL
      AND "approvedRetainedAmount" IS NULL AND "approvedReason" IS NULL AND "approvedReference" IS NULL)
  ),
  CONSTRAINT "SettlementRevision_lineage_check" CHECK (
    "version" > 0 AND ("predecessorId" IS NULL OR "predecessorId" <> "id") AND (
      ("revisionNumber" = 1 AND "predecessorId" IS NULL AND "amendmentReason" IS NULL
        AND "amendmentRequestedById" IS NULL AND "amendmentRequestedAt" IS NULL)
      OR ("revisionNumber" > 1 AND "predecessorId" IS NOT NULL AND COALESCE(btrim("amendmentReason"), '') <> ''
        AND "amendmentRequestedById" IS NOT NULL AND "amendmentRequestedAt" IS NOT NULL)
    )
  ),
  CONSTRAINT "SettlementRevision_discard_check" CHECK (
    ("status" = 'DISCARDED' AND "discardedById" IS NOT NULL AND "discardedAt" IS NOT NULL AND COALESCE(btrim("discardReason"), '') <> '')
    OR ("status" <> 'DISCARDED' AND "discardedById" IS NULL AND "discardedAt" IS NULL AND "discardReason" IS NULL)
  )
);
CREATE UNIQUE INDEX "SaleSettlementRevision_settlementId_revisionNumber_key" ON "SaleSettlementRevision"("settlementId", "revisionNumber");
CREATE INDEX "SaleSettlementRevision_predecessorId_idx" ON "SaleSettlementRevision"("predecessorId");
CREATE UNIQUE INDEX "SettlementRevision_one_draft_key" ON "SaleSettlementRevision"("settlementId") WHERE "status" = 'DRAFT';

ALTER TABLE "SaleCancellationSettlement" ADD COLUMN "currentApprovedRevisionId" TEXT
  REFERENCES "SaleSettlementRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "SaleCancellationSettlement_currentApprovedRevisionId_key"
  ON "SaleCancellationSettlement"("currentApprovedRevisionId");

CREATE TABLE "SaleSettlementCommand" (
  "id" TEXT PRIMARY KEY,
  "operation" "SaleSettlementCommandType" NOT NULL,
  "actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "revisionId" TEXT NOT NULL REFERENCES "SaleSettlementRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "expectedVersion" INTEGER,
  "resultVersion" INTEGER NOT NULL,
  "idempotencyKey" VARCHAR(100) NOT NULL,
  "payloadDigest" VARCHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SettlementCommand_identity_check" CHECK (
    btrim("idempotencyKey") <> '' AND "payloadDigest" ~ '^[0-9a-f]{64}$'
    AND (("operation" = 'INITIALIZE' AND "expectedVersion" IS NULL AND "resultVersion" = 1)
      OR ("operation" <> 'INITIALIZE' AND "expectedVersion" IS NOT NULL AND "expectedVersion" > 0 AND "resultVersion" = "expectedVersion" + 1))
  )
);
CREATE UNIQUE INDEX "SaleSettlementCommand_idempotencyKey_key" ON "SaleSettlementCommand"("idempotencyKey");
CREATE INDEX "SaleSettlementCommand_revisionId_idx" ON "SaleSettlementCommand"("revisionId");
CREATE TRIGGER "SettlementCommand_immutable"
BEFORE UPDATE OR DELETE ON "SaleSettlementCommand"
FOR EACH ROW EXECUTE FUNCTION prevent_immutable_sale_evidence_change();

CREATE FUNCTION guard_settlement_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent "SaleCancellationSettlement"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Financial revisions cannot be deleted' USING ERRCODE='55000'; END IF;
  SELECT * INTO parent FROM "SaleCancellationSettlement" WHERE id = NEW."settlementId" FOR UPDATE;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' OR NEW.version <> 1 OR (
      NEW."revisionNumber" = 1 AND (
        parent.status <> 'DRAFT' OR parent."approvedRetainedAmount" <> 0
        OR parent."retentionReason" IS NOT NULL OR parent."retentionApprovedAt" IS NOT NULL
        OR parent."retentionApprovedByUserId" IS NOT NULL OR parent."completedAt" IS NOT NULL
        OR parent."completedByUserId" IS NOT NULL OR parent."currentApprovedRevisionId" IS NOT NULL
        OR parent."grossReceived" <> NEW."grossSnapshot"
        OR EXISTS (SELECT 1 FROM "SaleRefund" WHERE "settlementId" = parent.id)
      )
    ) OR (NEW."revisionNumber" > 1 AND (
      NEW."predecessorId" IS DISTINCT FROM parent."currentApprovedRevisionId"
      OR NOT EXISTS (SELECT 1 FROM "SaleSettlementRevision" r WHERE r.id = NEW."predecessorId"
        AND r."settlementId" = parent.id AND r.status = 'APPROVED' AND r."revisionNumber" < NEW."revisionNumber")
      OR NEW."revisionNumber" <> (SELECT COALESCE(max(r."revisionNumber"), 0)::bigint + 1
        FROM "SaleSettlementRevision" r WHERE r."settlementId" = parent.id)
    )) THEN
      RAISE EXCEPTION 'Invalid settlement revision initial state or predecessor' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'DRAFT' OR NEW.version <> OLD.version + 1 OR
    (to_jsonb(NEW) - ARRAY['status','version','updatedAt','proposedRetainedAmount','proposedReason','proposedReference','proposedById','proposedAt','approvedRetainedAmount','approvedReason','approvedReference','approvedById','approvedAt','discardReason','discardedById','discardedAt'])
    IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['status','version','updatedAt','proposedRetainedAmount','proposedReason','proposedReference','proposedById','proposedAt','approvedRetainedAmount','approvedReason','approvedReference','approvedById','approvedAt','discardReason','discardedById','discardedAt'])
    OR (NEW.status <> 'DRAFT' AND
      ROW(NEW."proposedRetainedAmount",NEW."proposedReason",NEW."proposedReference",NEW."proposedById",NEW."proposedAt")
      IS DISTINCT FROM ROW(OLD."proposedRetainedAmount",OLD."proposedReason",OLD."proposedReference",OLD."proposedById",OLD."proposedAt"))
  THEN RAISE EXCEPTION 'Invalid or immutable settlement revision update' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SettlementRevision_write_guard" BEFORE INSERT OR UPDATE OR DELETE ON "SaleSettlementRevision"
FOR EACH ROW EXECUTE FUNCTION guard_settlement_revision();

CREATE FUNCTION guard_settlement_projection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE revision "SaleSettlementRevision"%ROWTYPE;
BEGIN
  IF NEW."currentApprovedRevisionId" IS NULL THEN
    IF TG_OP = 'UPDATE' THEN
      IF OLD."currentApprovedRevisionId" IS NOT NULL OR
        ROW(NEW."grossReceived",NEW."approvedRetainedAmount",NEW."retentionReason",NEW."retentionApprovedAt",NEW."retentionApprovedByUserId")
        IS DISTINCT FROM ROW(OLD."grossReceived",OLD."approvedRetainedAmount",OLD."retentionReason",OLD."retentionApprovedAt",OLD."retentionApprovedByUserId")
      THEN RAISE EXCEPTION 'Settlement projection requires approved revision evidence' USING ERRCODE='23514'; END IF;
    ELSIF NEW."approvedRetainedAmount" > 0 OR NEW."retentionReason" IS NOT NULL
      OR NEW."retentionApprovedAt" IS NOT NULL OR NEW."retentionApprovedByUserId" IS NOT NULL THEN
      RAISE EXCEPTION 'New settlement cannot contain unversioned retention' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO revision FROM "SaleSettlementRevision" WHERE id=NEW."currentApprovedRevisionId";
  IF NOT FOUND OR revision."settlementId" <> NEW.id OR revision.status <> 'APPROVED'
    OR (TG_OP = 'UPDATE' AND OLD."currentApprovedRevisionId" IS DISTINCT FROM NEW."currentApprovedRevisionId"
      AND revision."predecessorId" IS DISTINCT FROM OLD."currentApprovedRevisionId")
    OR ROW(NEW."grossReceived",NEW."approvedRetainedAmount",NEW."retentionReason",NEW."retentionApprovedAt",NEW."retentionApprovedByUserId")
      IS DISTINCT FROM ROW(revision."grossSnapshot",revision."approvedRetainedAmount",revision."approvedReason",revision."approvedAt",revision."approvedById")
  THEN RAISE EXCEPTION 'Settlement projection conflicts with approved revision' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SettlementProjection_guard" BEFORE INSERT OR UPDATE ON "SaleCancellationSettlement"
FOR EACH ROW EXECUTE FUNCTION guard_settlement_projection();

CREATE FUNCTION require_settlement_approval_projection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'APPROVED' AND NOT EXISTS (
    SELECT 1 FROM "SaleCancellationSettlement" s WHERE s.id = NEW."settlementId"
      AND s."currentApprovedRevisionId" = NEW.id
  ) THEN RAISE EXCEPTION 'Approved revision must become current in the same transaction' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "SettlementRevision_approval_projection"
AFTER UPDATE ON "SaleSettlementRevision" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION require_settlement_approval_projection();

COMMIT;
