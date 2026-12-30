BEGIN;

ALTER TABLE "SaleDeletionTombstone"
  ALTER COLUMN "deletionReason" DROP NOT NULL,
  DROP CONSTRAINT "SaleDeletionTombstone_reason_check",
  ADD CONSTRAINT "SaleDeletionTombstone_reason_check"
    CHECK ("deletionReason" IS NULL OR length(btrim("deletionReason")) BETWEEN 1 AND 2000);

-- Validate exact persisted inventory evidence; no manually typed placeholder is needed when the database already owns the movement and return records.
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
      AND jsonb_typeof(t."inventoryCorrectionEvidence"->'movementIds') = 'array'
      AND NOT EXISTS (
        SELECT 1 FROM public."InventoryMovement" movement
        WHERE movement."saleId" = OLD."id"
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(t."inventoryCorrectionEvidence"->'movementIds') evidence
            WHERE evidence = movement.id
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(t."inventoryCorrectionEvidence"->'movementIds') evidence
        WHERE NOT EXISTS (
          SELECT 1 FROM public."InventoryMovement" movement
          WHERE movement."saleId" = OLD."id" AND movement.id = evidence
        )
      )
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
              AND (
  evidence->>'kind' = 'RECONCILED'
  OR (
    evidence->>'kind' = 'VERIFIED_REFUND'
    AND length(btrim(COALESCE(evidence->>'reference', ''))) > 0
    AND EXISTS (
      SELECT 1
      FROM public."SaleRefund" refund
      JOIN public."SaleCancellationSettlement" settlement ON settlement.id = refund."settlementId"
      JOIN public."SaleCancellation" cancellation ON cancellation.id = settlement."cancellationId"
      WHERE cancellation."saleId" = OLD."id"
        AND settlement.status = 'COMPLETED'::public."SaleSettlementStatus"
        AND refund.status = 'PAID'::public."SaleRefundStatus"
        AND refund."paidAt" IS NOT NULL AND refund."confirmedByUserId" IS NOT NULL
        AND refund.reference = evidence->>'reference'
        AND NOT EXISTS (SELECT 1 FROM public."SaleRefundReversal" reversal WHERE reversal."refundId" = refund.id)
    )
  )
)
          )
      )
      AND (OLD."advancePayment" = 0 OR (
        t."financialEligibilityEvidence"->'advance'->>'kind' IN ('RECONCILED', 'VERIFIED_REFUND')
        AND (
  t."financialEligibilityEvidence"->'advance'->>'kind' = 'RECONCILED'
  OR (
    t."financialEligibilityEvidence"->'advance'->>'kind' = 'VERIFIED_REFUND'
    AND length(btrim(COALESCE(t."financialEligibilityEvidence"->'advance'->>'reference', ''))) > 0
    AND EXISTS (
      SELECT 1
      FROM public."SaleRefund" refund
      JOIN public."SaleCancellationSettlement" settlement ON settlement.id = refund."settlementId"
      JOIN public."SaleCancellation" cancellation ON cancellation.id = settlement."cancellationId"
      WHERE cancellation."saleId" = OLD."id"
        AND settlement.status = 'COMPLETED'::public."SaleSettlementStatus"
        AND refund.status = 'PAID'::public."SaleRefundStatus"
        AND refund."paidAt" IS NOT NULL AND refund."confirmedByUserId" IS NOT NULL
        AND refund.reference = t."financialEligibilityEvidence"->'advance'->>'reference'
        AND NOT EXISTS (SELECT 1 FROM public."SaleRefundReversal" reversal WHERE reversal."refundId" = refund.id)
    )
  )
)
      ))
  ) THEN
    RAISE EXCEPTION 'Sale deletion requires current, verified reconciliation evidence and a matching tombstone' USING ERRCODE = '55000';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sale_identity_require_tombstone() FROM PUBLIC;

COMMIT;
