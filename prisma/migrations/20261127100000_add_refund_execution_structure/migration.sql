-- CreateEnum
CREATE TYPE "RefundMovementDirection" AS ENUM ('FORWARD', 'RECOVERY');

-- CreateEnum
CREATE TYPE "RefundMovementAttemptStatus" AS ENUM ('OPEN', 'UNCERTAIN', 'VERIFIED_NO_MOVEMENT', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "RefundReferenceKind" AS ENUM ('SYSTEM_CASH', 'PHYSICAL_CASH', 'BANK');

-- CreateEnum
CREATE TYPE "RefundMovementIncidentKind" AS ENUM ('INCORRECT_RECIPIENT', 'INCORRECT_DESTINATION', 'UNEXPECTED_AMOUNT', 'CONFLICTING_REFERENCE', 'DISPUTED_MOVEMENT');

-- CreateEnum
CREATE TYPE "RefundMovementIncidentStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED');

-- CreateEnum
CREATE TYPE "RefundMovementIncidentScope" AS ENUM ('REFUND', 'SETTLEMENT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'VERIFY_REFUND_DESTINATION';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'APPROVE_REFUND_RETURN_EXCEPTION';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'CLAIM_REFUND_EXECUTION';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'CLAIM_REFUND_RECOVERY';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'MARK_REFUND_MOVEMENT_UNCERTAIN';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'VERIFY_REFUND_NO_MOVEMENT';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'CLOSE_FAILED_REFUND';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'CONFIRM_REFUND_DISBURSEMENT';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'CONFIRM_REFUND_RECOVERY';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'CLEAR_REFUND_RECOVERY';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'OPEN_REFUND_INCIDENT';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'REVIEW_REFUND_INCIDENT';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'RESOLVE_REFUND_INCIDENT';
ALTER TYPE "SaleSettlementCommandType" ADD VALUE 'CORRECT_REFUND_REFERENCE';

-- AlterTable
ALTER TABLE "SaleSettlementCommand" ADD COLUMN     "expectedMovementVersion" INTEGER,
ADD COLUMN     "movementAttemptId" TEXT,
ADD COLUMN     "movementEvidence" JSONB,
ADD COLUMN     "movementIncidentId" TEXT,
ADD COLUMN     "resultMovementVersion" INTEGER,
ADD COLUMN     "resultVerificationId" TEXT;

-- AlterTable
ALTER TABLE "SaleRefundReversal" ADD COLUMN     "movementAttemptId" TEXT;

-- CreateTable
CREATE TABLE "RefundOriginAccount" (
    "id" TEXT NOT NULL,
    "channelKey" VARCHAR(100) NOT NULL,
    "protectedAccountKey" VARCHAR(160) NOT NULL,
    "maskedLabel" VARCHAR(100) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "RefundOriginAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundReferenceNamespace" (
    "id" TEXT NOT NULL,
    "kind" "RefundReferenceKind" NOT NULL,
    "issuerKey" VARCHAR(100) NOT NULL,
    "scopeKey" VARCHAR(100) NOT NULL,
    "originatingAccountId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "RefundReferenceNamespace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundMovementAttempt" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "approvedRevisionId" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "direction" "RefundMovementDirection" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "RefundMovementAttemptStatus" NOT NULL DEFAULT 'OPEN',
    "exactAmount" DECIMAL(12,2) NOT NULL,
    "method" "SaleRefundMethod" NOT NULL,
    "initiatedById" TEXT NOT NULL,
    "initiatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responsibleAdminId" TEXT NOT NULL,
    "followUpDueAt" TIMESTAMP(3),
    "destinationVerificationId" TEXT,
    "returnExceptionId" TEXT,

    CONSTRAINT "RefundMovementAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundDestinationVerification" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "approvedRevisionId" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "forwardSequence" INTEGER NOT NULL,
    "originatingAccountId" TEXT NOT NULL,
    "destinationIdentityToken" VARCHAR(160) NOT NULL,
    "tokenVersion" INTEGER NOT NULL,
    "maskedDestination" VARCHAR(80) NOT NULL,
    "beneficiaryDisplay" VARCHAR(200) NOT NULL,
    "verificationMethod" VARCHAR(120) NOT NULL,
    "verifiedById" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidenceLocator" VARCHAR(200) NOT NULL,
    "commandId" TEXT NOT NULL,

    CONSTRAINT "RefundDestinationVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundMovementReference" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "namespaceId" TEXT NOT NULL,
    "canonicalReference" VARCHAR(200) NOT NULL,
    "originalReference" VARCHAR(200) NOT NULL,
    "commandId" TEXT NOT NULL,

    CONSTRAINT "RefundMovementReference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundReturnException" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "approvedRevisionId" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "forwardSequence" INTEGER NOT NULL,
    "scopeDigest" VARCHAR(64) NOT NULL,
    "unresolvedItemEvidence" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "evidenceLocator" VARCHAR(200) NOT NULL,
    "approvedById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "commandId" TEXT NOT NULL,

    CONSTRAINT "RefundReturnException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundMovementIncident" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "approvedRevisionId" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "relatedAttemptId" TEXT,
    "kind" "RefundMovementIncidentKind" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "RefundMovementIncidentStatus" NOT NULL DEFAULT 'OPEN',
    "blockScope" "RefundMovementIncidentScope" NOT NULL,
    "responsibleAdminId" TEXT NOT NULL,
    "followUpDueAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RefundMovementIncident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundRecoveryClearance" (
    "id" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "reversalId" TEXT NOT NULL,
    "approvedById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "commandId" TEXT NOT NULL,
    "evidenceLocator" VARCHAR(200) NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "RefundRecoveryClearance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RefundOriginAccount_channelKey_protectedAccountKey_key" ON "RefundOriginAccount"("channelKey", "protectedAccountKey");

-- CreateIndex
CREATE UNIQUE INDEX "RefundReferenceNamespace_kind_issuerKey_scopeKey_key" ON "RefundReferenceNamespace"("kind", "issuerKey", "scopeKey");

-- CreateIndex
CREATE UNIQUE INDEX "RefundMovementAttempt_destinationVerificationId_key" ON "RefundMovementAttempt"("destinationVerificationId");

-- CreateIndex
CREATE UNIQUE INDEX "RefundMovementAttempt_returnExceptionId_key" ON "RefundMovementAttempt"("returnExceptionId");

-- CreateIndex
CREATE INDEX "RefundMovementAttempt_settlementId_status_idx" ON "RefundMovementAttempt"("settlementId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RefundMovementAttempt_refundId_direction_sequence_key" ON "RefundMovementAttempt"("refundId", "direction", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "RefundMovementAttempt_refundId_id_key" ON "RefundMovementAttempt"("refundId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RefundDestinationVerification_commandId_key" ON "RefundDestinationVerification"("commandId");

-- CreateIndex
CREATE INDEX "RefundDestinationVerification_refundId_forwardSequence_veri_idx" ON "RefundDestinationVerification"("refundId", "forwardSequence", "verifiedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RefundDestinationVerification_refundId_id_key" ON "RefundDestinationVerification"("refundId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RefundMovementReference_commandId_key" ON "RefundMovementReference"("commandId");

-- CreateIndex
CREATE INDEX "RefundMovementReference_attemptId_idx" ON "RefundMovementReference"("attemptId");

-- CreateIndex
CREATE UNIQUE INDEX "RefundMovementReference_namespaceId_canonicalReference_key" ON "RefundMovementReference"("namespaceId", "canonicalReference");

-- CreateIndex
CREATE UNIQUE INDEX "RefundReturnException_commandId_key" ON "RefundReturnException"("commandId");

-- CreateIndex
CREATE INDEX "RefundReturnException_refundId_forwardSequence_idx" ON "RefundReturnException"("refundId", "forwardSequence");

-- CreateIndex
CREATE UNIQUE INDEX "RefundReturnException_refundId_id_key" ON "RefundReturnException"("refundId", "id");

-- CreateIndex
CREATE INDEX "RefundMovementIncident_settlementId_status_idx" ON "RefundMovementIncident"("settlementId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RefundMovementIncident_refundId_id_key" ON "RefundMovementIncident"("refundId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RefundRecoveryClearance_reversalId_key" ON "RefundRecoveryClearance"("reversalId");

-- CreateIndex
CREATE UNIQUE INDEX "RefundRecoveryClearance_commandId_key" ON "RefundRecoveryClearance"("commandId");

-- CreateIndex
CREATE UNIQUE INDEX "RefundRecoveryClearance_refundId_reversalId_key" ON "RefundRecoveryClearance"("refundId", "reversalId");

-- CreateIndex
CREATE UNIQUE INDEX "SaleRefundReversal_movementAttemptId_key" ON "SaleRefundReversal"("movementAttemptId");

-- CreateIndex
CREATE UNIQUE INDEX "SaleRefundReversal_refundId_id_key" ON "SaleRefundReversal"("refundId", "id");

-- AddForeignKey
ALTER TABLE "SaleSettlementCommand" ADD CONSTRAINT "SaleSettlementCommand_targetRefundId_movementAttemptId_fkey" FOREIGN KEY ("targetRefundId", "movementAttemptId") REFERENCES "RefundMovementAttempt"("refundId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleSettlementCommand" ADD CONSTRAINT "SaleSettlementCommand_targetRefundId_movementIncidentId_fkey" FOREIGN KEY ("targetRefundId", "movementIncidentId") REFERENCES "RefundMovementIncident"("refundId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleRefundReversal" ADD CONSTRAINT "SaleRefundReversal_refundId_movementAttemptId_fkey" FOREIGN KEY ("refundId", "movementAttemptId") REFERENCES "RefundMovementAttempt"("refundId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundReferenceNamespace" ADD CONSTRAINT "RefundReferenceNamespace_originatingAccountId_fkey" FOREIGN KEY ("originatingAccountId") REFERENCES "RefundOriginAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementAttempt" ADD CONSTRAINT "RefundMovementAttempt_settlementId_approvedRevisionId_refu_fkey" FOREIGN KEY ("settlementId", "approvedRevisionId", "refundId") REFERENCES "SaleRefund"("settlementId", "approvedRevisionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementAttempt" ADD CONSTRAINT "RefundMovementAttempt_initiatedById_fkey" FOREIGN KEY ("initiatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementAttempt" ADD CONSTRAINT "RefundMovementAttempt_responsibleAdminId_fkey" FOREIGN KEY ("responsibleAdminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementAttempt" ADD CONSTRAINT "RefundMovementAttempt_refundId_destinationVerificationId_fkey" FOREIGN KEY ("refundId", "destinationVerificationId") REFERENCES "RefundDestinationVerification"("refundId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementAttempt" ADD CONSTRAINT "RefundMovementAttempt_refundId_returnExceptionId_fkey" FOREIGN KEY ("refundId", "returnExceptionId") REFERENCES "RefundReturnException"("refundId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundDestinationVerification" ADD CONSTRAINT "RefundDestinationVerification_settlementId_approvedRevisio_fkey" FOREIGN KEY ("settlementId", "approvedRevisionId", "refundId") REFERENCES "SaleRefund"("settlementId", "approvedRevisionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundDestinationVerification" ADD CONSTRAINT "RefundDestinationVerification_originatingAccountId_fkey" FOREIGN KEY ("originatingAccountId") REFERENCES "RefundOriginAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundDestinationVerification" ADD CONSTRAINT "RefundDestinationVerification_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundDestinationVerification" ADD CONSTRAINT "RefundDestinationVerification_commandId_fkey" FOREIGN KEY ("commandId") REFERENCES "SaleSettlementCommand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementReference" ADD CONSTRAINT "RefundMovementReference_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "RefundMovementAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementReference" ADD CONSTRAINT "RefundMovementReference_namespaceId_fkey" FOREIGN KEY ("namespaceId") REFERENCES "RefundReferenceNamespace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementReference" ADD CONSTRAINT "RefundMovementReference_commandId_fkey" FOREIGN KEY ("commandId") REFERENCES "SaleSettlementCommand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundReturnException" ADD CONSTRAINT "RefundReturnException_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundReturnException" ADD CONSTRAINT "RefundReturnException_settlementId_approvedRevisionId_refu_fkey" FOREIGN KEY ("settlementId", "approvedRevisionId", "refundId") REFERENCES "SaleRefund"("settlementId", "approvedRevisionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundReturnException" ADD CONSTRAINT "RefundReturnException_commandId_fkey" FOREIGN KEY ("commandId") REFERENCES "SaleSettlementCommand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementIncident" ADD CONSTRAINT "RefundMovementIncident_responsibleAdminId_fkey" FOREIGN KEY ("responsibleAdminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementIncident" ADD CONSTRAINT "RefundMovementIncident_settlementId_approvedRevisionId_ref_fkey" FOREIGN KEY ("settlementId", "approvedRevisionId", "refundId") REFERENCES "SaleRefund"("settlementId", "approvedRevisionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundMovementIncident" ADD CONSTRAINT "RefundMovementIncident_refundId_relatedAttemptId_fkey" FOREIGN KEY ("refundId", "relatedAttemptId") REFERENCES "RefundMovementAttempt"("refundId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundRecoveryClearance" ADD CONSTRAINT "RefundRecoveryClearance_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundRecoveryClearance" ADD CONSTRAINT "RefundRecoveryClearance_refundId_reversalId_fkey" FOREIGN KEY ("refundId", "reversalId") REFERENCES "SaleRefundReversal"("refundId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundRecoveryClearance" ADD CONSTRAINT "RefundRecoveryClearance_commandId_fkey" FOREIGN KEY ("commandId") REFERENCES "SaleSettlementCommand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

