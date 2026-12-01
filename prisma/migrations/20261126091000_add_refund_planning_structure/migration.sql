BEGIN;

ALTER TABLE "SaleCancellationSettlement" ADD COLUMN "reservationEpoch" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "SaleRefund"
  ADD COLUMN "approvedRevisionId" TEXT,
  ADD COLUMN "purpose" TEXT,
  ADD COLUMN "version" INTEGER,
  ADD COLUMN "recipientBasis" "SaleRefundRecipientBasis",
  ADD COLUMN "recipientAuthorizationId" TEXT,
  ADD COLUMN "terminalByUserId" TEXT,
  ADD COLUMN "terminalAt" TIMESTAMP(3),
  ADD COLUMN "terminalReason" TEXT,
  ADD COLUMN "supersededByRevisionId" TEXT,
  ADD COLUMN "replacesRefundId" TEXT;
ALTER TABLE "SaleSettlementCommand"
  ADD COLUMN "settlementId" TEXT,
  ADD COLUMN "targetRefundId" TEXT,
  ADD COLUMN "resultRefundId" TEXT,
  ADD COLUMN "recipientAuthorizationId" TEXT,
  ADD COLUMN "predecessorRevisionId" TEXT,
  ADD COLUMN "expectedRefundVersion" INTEGER,
  ADD COLUMN "resultRefundVersion" INTEGER;

CREATE TABLE "SaleRefundRecipientAuthorization" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "approvedRevisionId" TEXT NOT NULL,
    "planIntentId" VARCHAR(100) NOT NULL,
    "intentVersion" INTEGER NOT NULL,
    "intentDigest" VARCHAR(64) NOT NULL,
    "recipient" VARCHAR(200) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "SaleRefundMethod" NOT NULL,
    "reason" TEXT NOT NULL,
    "authorizedByUserId" TEXT NOT NULL,
    "authorizedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaleRefundRecipientAuthorization_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaleSettlementRevision_settlementId_id_key" ON "SaleSettlementRevision"("settlementId", "id");
CREATE UNIQUE INDEX "SaleRefund_recipientAuthorizationId_key" ON "SaleRefund"("recipientAuthorizationId");
CREATE UNIQUE INDEX "SaleRefund_replacesRefundId_key" ON "SaleRefund"("replacesRefundId");
CREATE INDEX "SaleRefund_revision_status_idx" ON "SaleRefund"("settlementId", "approvedRevisionId", "status");
CREATE UNIQUE INDEX "SaleRefund_revision_scope_key" ON "SaleRefund"("settlementId", "approvedRevisionId", "id");
CREATE UNIQUE INDEX "RefundRecipientAuthorization_scope_key" ON "SaleRefundRecipientAuthorization"("settlementId", "approvedRevisionId", "id");
CREATE UNIQUE INDEX "RefundRecipientAuthorization_intent_key" ON "SaleRefundRecipientAuthorization"("settlementId", "approvedRevisionId", "planIntentId");
ALTER TABLE "SaleSettlementCommand" ADD CONSTRAINT "SettlementCommand_scoped_revision_fkey" FOREIGN KEY ("settlementId", "revisionId") REFERENCES "SaleSettlementRevision"("settlementId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleSettlementCommand" ADD CONSTRAINT "SettlementCommand_predecessor_fkey" FOREIGN KEY ("settlementId", "predecessorRevisionId") REFERENCES "SaleSettlementRevision"("settlementId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleSettlementCommand" ADD CONSTRAINT "SettlementCommand_target_refund_fkey" FOREIGN KEY ("settlementId", "revisionId", "targetRefundId") REFERENCES "SaleRefund"("settlementId", "approvedRevisionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleSettlementCommand" ADD CONSTRAINT "SettlementCommand_result_refund_fkey" FOREIGN KEY ("settlementId", "revisionId", "resultRefundId") REFERENCES "SaleRefund"("settlementId", "approvedRevisionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleSettlementCommand" ADD CONSTRAINT "SettlementCommand_recipient_auth_fkey" FOREIGN KEY ("settlementId", "revisionId", "recipientAuthorizationId") REFERENCES "SaleRefundRecipientAuthorization"("settlementId", "approvedRevisionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefund" ADD CONSTRAINT "SaleRefund_approved_revision_fkey" FOREIGN KEY ("settlementId", "approvedRevisionId") REFERENCES "SaleSettlementRevision"("settlementId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefund" ADD CONSTRAINT "SaleRefund_superseding_revision_fkey" FOREIGN KEY ("settlementId", "supersededByRevisionId") REFERENCES "SaleSettlementRevision"("settlementId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefund" ADD CONSTRAINT "SaleRefund_recipient_auth_fkey" FOREIGN KEY ("settlementId", "approvedRevisionId", "recipientAuthorizationId") REFERENCES "SaleRefundRecipientAuthorization"("settlementId", "approvedRevisionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefund" ADD CONSTRAINT "SaleRefund_terminalByUserId_fkey" FOREIGN KEY ("terminalByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefund" ADD CONSTRAINT "SaleRefund_replaces_refund_fkey" FOREIGN KEY ("settlementId", "approvedRevisionId", "replacesRefundId") REFERENCES "SaleRefund"("settlementId", "approvedRevisionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefundRecipientAuthorization" ADD CONSTRAINT "SaleRefundRecipientAuthorization_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "SaleCancellationSettlement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefundRecipientAuthorization" ADD CONSTRAINT "RefundRecipientAuthorization_approved_revision_fkey" FOREIGN KEY ("settlementId", "approvedRevisionId") REFERENCES "SaleSettlementRevision"("settlementId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SaleRefundRecipientAuthorization" ADD CONSTRAINT "SaleRefundRecipientAuthorization_authorizedByUserId_fkey" FOREIGN KEY ("authorizedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaleCancellationSettlement"
  ADD CONSTRAINT "Settlement_reservation_epoch_nonnegative" CHECK ("reservationEpoch" >= 0),
  ADD CONSTRAINT "Settlement_reservation_epoch_dormant" CHECK ("reservationEpoch" = 0);

ALTER TABLE "SaleRefund"
  ADD CONSTRAINT "SaleRefund_plan_structure_check" CHECK ((
    ("version" IS NULL OR "version" > 0)
    AND ("approvedRevisionId" IS NOT NULL OR (
      "version" IS NULL AND "purpose" IS NULL AND "recipientBasis" IS NULL AND "recipientAuthorizationId" IS NULL
      AND "terminalByUserId" IS NULL AND "terminalAt" IS NULL AND "terminalReason" IS NULL
      AND "supersededByRevisionId" IS NULL AND "replacesRefundId" IS NULL
    ))
    AND ("approvedRevisionId" IS NULL OR (
      "version" IS NOT NULL AND length(btrim(COALESCE("purpose", ''))) BETWEEN 1 AND 2000
      AND "recipientBasis" IS NOT NULL AND "method" IN ('CASH', 'BANK_TRANSFER')
      AND (("recipientBasis" = 'AUTHORIZED_ALTERNATIVE') = ("recipientAuthorizationId" IS NOT NULL))
    ))
  ) IS TRUE),
  ADD CONSTRAINT "SaleRefund_terminal_evidence_check" CHECK ((
    ("status" IN ('WITHDRAWN','SUPERSEDED') AND "approvedRevisionId" IS NOT NULL
      AND "terminalByUserId" IS NOT NULL AND "terminalAt" IS NOT NULL
      AND length(btrim(COALESCE("terminalReason", ''))) BETWEEN 1 AND 2000
      AND ("status" = 'SUPERSEDED' OR "supersededByRevisionId" IS NULL)
      AND "initiatedAt" IS NULL AND "paidAt" IS NULL AND "confirmedByUserId" IS NULL
      AND "failedAt" IS NULL AND "failureReason" IS NULL)
    OR ("status" NOT IN ('WITHDRAWN','SUPERSEDED') AND "terminalByUserId" IS NULL AND "terminalAt" IS NULL
      AND "terminalReason" IS NULL AND "supersededByRevisionId" IS NULL)
  ) IS TRUE),
  ADD CONSTRAINT "SaleRefund_replacement_not_self_check" CHECK ("replacesRefundId" IS DISTINCT FROM id),
  ADD CONSTRAINT "SaleRefund_versioned_planning_dormant" CHECK (
    "approvedRevisionId" IS NULL AND "status" NOT IN ('WITHDRAWN','SUPERSEDED')
  );

ALTER TABLE "SaleRefundRecipientAuthorization"
  ADD CONSTRAINT "RefundRecipientAuthorization_intent_check" CHECK (
    "intentVersion" > 0 AND "intentDigest" ~ '^[0-9a-f]{64}$' AND btrim("planIntentId") <> ''
    AND btrim("recipient") <> '' AND amount > 0 AND method IN ('CASH','BANK_TRANSFER')
    AND length(btrim(reason)) BETWEEN 1 AND 2000
  ),
  ADD CONSTRAINT "RefundRecipientAuthorization_dormant" CHECK (false);

ALTER TABLE "SaleSettlementCommand"
  ADD CONSTRAINT "SettlementCommand_extended_evidence_dormant" CHECK (
    "settlementId" IS NULL
    AND "predecessorRevisionId" IS NULL AND "targetRefundId" IS NULL AND "resultRefundId" IS NULL
    AND "recipientAuthorizationId" IS NULL AND "expectedRefundVersion" IS NULL AND "resultRefundVersion" IS NULL
  );

COMMIT;
