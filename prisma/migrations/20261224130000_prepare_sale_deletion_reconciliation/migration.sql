-- Add durable request identity and a deletion-time snapshot before the
-- authenticated Option B deletion service can be enabled.
BEGIN;

ALTER TABLE "SaleDeletionTombstone"
  ADD COLUMN "requestKey" UUID,
  ADD COLUMN "requestDigest" VARCHAR(64),
  ADD COLUMN "reconciliationDigest" VARCHAR(64),
  ADD COLUMN "expectedUpdatedAt" TIMESTAMP(3),
  ADD COLUMN "deletionSnapshot" JSONB;

CREATE UNIQUE INDEX "SaleDeletionTombstone_requestKey_key"
  ON "SaleDeletionTombstone"("requestKey");

ALTER TABLE "SaleDeletionTombstone"
  DROP CONSTRAINT "SaleDeletionTombstone_financial_check",
  ADD CONSTRAINT "SaleDeletionTombstone_financial_check" CHECK (
    "originalTotalAmount" >= 0 AND "originalAdvancePayment" >= 0 AND
    "paymentCount" >= 0 AND "postedPaymentTotal" >= 0 AND
    "refundCount" >= 0 AND "settlementCount" >= 0 AND
    jsonb_typeof("financialEligibilityEvidence") IN ('object', 'array') AND
    jsonb_typeof("inventoryCorrectionEvidence") IN ('object', 'array') AND
    (("requestKey" IS NULL AND "requestDigest" IS NULL AND "reconciliationDigest" IS NULL AND
      "expectedUpdatedAt" IS NULL AND "deletionSnapshot" IS NULL) OR
     ("requestKey" IS NOT NULL AND "requestDigest" IS NOT NULL AND "requestDigest" ~ '^[0-9a-f]{64}$' AND
      "reconciliationDigest" IS NOT NULL AND "reconciliationDigest" ~ '^[0-9a-f]{64}$' AND "expectedUpdatedAt" IS NOT NULL AND
      "deletionSnapshot" IS NOT NULL AND jsonb_typeof("financialEligibilityEvidence"->'payments') = 'array'))
  );

CREATE OR REPLACE FUNCTION public.sale_identity_require_tombstone()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public."SaleDeletionTombstone" t
    WHERE t."originalSaleId" = OLD."id"
      AND t."billNumber" = OLD."billNumber"
      AND t."expectedUpdatedAt" = OLD."updatedAt"
      AND t."originalStatus" = OLD."status"
      AND t."originalTotalAmount" = OLD."totalAmount"
      AND t."originalAdvancePayment" = OLD."advancePayment"
      AND t."paymentCount" = (SELECT count(*)::integer FROM public."Payment" p WHERE p."saleId" = OLD."id")
      AND t."postedPaymentTotal" = COALESCE((
        SELECT sum(p."amount") FROM public."Payment" p
        WHERE p."saleId" = OLD."id" AND p."status" = 'POSTED'::public."PaymentStatus"
      ), 0)
      AND t."settlementCount" = (
        SELECT count(*)::integer
        FROM public."SaleCancellationSettlement" settlement
        JOIN public."SaleCancellation" cancellation ON cancellation.id = settlement."cancellationId"
        WHERE cancellation."saleId" = OLD."id"
      )
      AND t."writeOffHistoryPresent" = (OLD."status" = 'WRITTEN_OFF'::public."SaleStatus")
      AND t."requestKey" IS NOT NULL
      AND t."requestDigest" ~ '^[0-9a-f]{64}$'
      AND t."reconciliationDigest" ~ '^[0-9a-f]{64}$'
      AND t."deletionSnapshot" IS NOT NULL
      AND t."inventoryCorrectionVerified" = TRUE
      AND length(btrim(COALESCE(t."inventoryCorrectionReference", ''))) > 0
      AND jsonb_typeof(t."financialEligibilityEvidence") = 'object'
      AND jsonb_typeof(t."financialEligibilityEvidence"->'payments') = 'array'
      AND t."financialEligibilityEvidence"->>'verified' = 'true'
      AND t."financialEligibilityEvidence"->>'verifiedByUserId' = t."approvedByUserId"
      AND jsonb_typeof(t."inventoryCorrectionEvidence") = 'object'
      AND t."inventoryCorrectionEvidence"->>'verifiedByUserId' = t."approvedByUserId"
      AND jsonb_typeof(t."inventoryCorrectionEvidence"->'receiptItems') = 'array'
      AND t."refundCount" = (
        SELECT count(*)::integer
        FROM public."SaleRefund" refund
        JOIN public."SaleCancellationSettlement" settlement ON settlement.id = refund."settlementId"
        JOIN public."SaleCancellation" cancellation ON cancellation.id = settlement."cancellationId"
        WHERE cancellation."saleId" = OLD."id"
      )
      AND NOT EXISTS (
        SELECT 1 FROM public."SaleCancellation" cancellation
        WHERE cancellation."saleId" = OLD."id"
          AND cancellation.status NOT IN ('COMPLETED'::public."SaleCancellationStatus",
            'REJECTED'::public."SaleCancellationStatus", 'ABANDONED'::public."SaleCancellationStatus")
      )
      AND NOT EXISTS (
        SELECT 1 FROM public."SaleCancellationSettlement" settlement
        JOIN public."SaleCancellation" cancellation ON cancellation.id = settlement."cancellationId"
        WHERE cancellation."saleId" = OLD."id" AND settlement.status <> 'COMPLETED'::public."SaleSettlementStatus"
      )
      AND NOT EXISTS (
        SELECT 1 FROM public."SaleReturn" sale_return
        JOIN public."SaleCancellation" cancellation ON cancellation.id = sale_return."cancellationId"
        WHERE cancellation."saleId" = OLD."id" AND sale_return.status <> 'COMPLETED'::public."SaleReturnStatus"
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public."SaleReturnReceiptItem" receipt_item
        JOIN public."SaleReturnReceipt" receipt ON receipt.id = receipt_item."receiptId"
        JOIN public."SaleReturn" sale_return ON sale_return.id = receipt."saleReturnId"
        JOIN public."SaleCancellation" cancellation ON cancellation.id = sale_return."cancellationId"
        WHERE cancellation."saleId" = OLD."id"
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(t."inventoryCorrectionEvidence"->'receiptItems') evidence
            WHERE evidence->>'id' = receipt_item.id
          )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public."SaleReturnReceiptItem" receipt_item
        JOIN public."SaleReturnReceipt" receipt ON receipt.id = receipt_item."receiptId"
        JOIN public."SaleReturn" sale_return ON sale_return.id = receipt."saleReturnId"
        JOIN public."SaleCancellation" cancellation ON cancellation.id = sale_return."cancellationId"
        WHERE cancellation."saleId" = OLD."id"
          AND (
            COALESCE((
              SELECT sum(inspection_item.quantity)
              FROM public."SaleReturnInspectionItem" inspection_item
              JOIN public."SaleReturnInspection" inspection ON inspection.id = inspection_item."inspectionId"
              WHERE inspection_item."receiptItemId" = receipt_item.id AND inspection."finalizedAt" IS NOT NULL
            ), 0) <> receipt_item.quantity
            OR EXISTS (
              SELECT 1
              FROM public."SaleReturnInspectionItem" inspection_item
              JOIN public."SaleReturnInspection" inspection ON inspection.id = inspection_item."inspectionId"
              WHERE inspection_item."receiptItemId" = receipt_item.id AND inspection."finalizedAt" IS NOT NULL
                AND NOT EXISTS (
                  SELECT 1 FROM public."SaleReturnDisposition" disposition
                  WHERE disposition."inspectionItemId" = inspection_item.id
                    AND disposition.quantity = inspection_item.quantity
                    AND ((inspection_item.outcome = 'RESTOCKABLE'::public."SaleReturnInspectionOutcome"
                          AND disposition.type = 'RETURNED_RESTOCKABLE'::public."SaleReturnDispositionType")
                      OR (inspection_item.outcome = 'NOT_RESTOCKABLE'::public."SaleReturnInspectionOutcome"
                          AND disposition.type = 'RETURNED_NOT_RESTOCKABLE'::public."SaleReturnDispositionType"))
                )
            )
          )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public."Payment" p
        WHERE p."saleId" = OLD."id" AND p.status = 'POSTED'::public."PaymentStatus"
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(t."financialEligibilityEvidence"->'payments') evidence
            WHERE evidence->>'paymentId' = p.id
              AND evidence->>'kind' IN ('RECONCILED', 'VERIFIED_REFUND')
              AND length(btrim(COALESCE(evidence->>'reference', ''))) > 0
          )
      )
      AND (OLD."advancePayment" = 0 OR (
        t."financialEligibilityEvidence"->'advance'->>'kind' IN ('RECONCILED', 'VERIFIED_REFUND')
        AND length(btrim(COALESCE(t."financialEligibilityEvidence"->'advance'->>'reference', ''))) > 0
      ))
  ) THEN
    RAISE EXCEPTION 'Sale deletion requires current, verified reconciliation evidence and a matching tombstone' USING ERRCODE = '55000';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sale_identity_require_tombstone() FROM PUBLIC;

COMMIT;
