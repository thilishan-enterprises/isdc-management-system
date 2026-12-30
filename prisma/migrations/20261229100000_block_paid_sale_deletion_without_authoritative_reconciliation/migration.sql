BEGIN;

-- A caller supplied tombstone is not authoritative reconciliation evidence.
-- No persisted record currently binds a posted payment or sale advance to a
-- verified settlement, so direct SQL must not be able to detach either.
CREATE OR REPLACE FUNCTION public.sale_identity_block_unreconciled_financial_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD."advancePayment" > 0 THEN
    RAISE EXCEPTION 'Sale deletion is blocked while an advance lacks authoritative reconciliation evidence'
      USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public."Payment" payment
    WHERE payment."saleId" = OLD."id"
      AND payment.status = 'POSTED'::public."PaymentStatus"
  ) THEN
    RAISE EXCEPTION 'Sale deletion is blocked while a posted payment lacks authoritative reconciliation evidence'
      USING ERRCODE = '55000';
  END IF;

  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.sale_identity_block_unreconciled_financial_delete() FROM PUBLIC;

CREATE TRIGGER "Sale_block_unreconciled_financial_delete"
BEFORE DELETE ON public."Sale"
FOR EACH ROW
EXECUTE FUNCTION public.sale_identity_block_unreconciled_financial_delete();

COMMIT;
