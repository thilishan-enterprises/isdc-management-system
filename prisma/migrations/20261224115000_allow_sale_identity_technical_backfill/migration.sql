BEGIN;

-- Migration 20261224120000 adds saleIdentityId and backfills immutable history
-- before it installs its final deletion-detach-aware guards.  Permit that
-- exact NULL-to-sale-id identity-only transition for the existing immutable
-- guards.  Once migration 52 has completed, these columns are NOT NULL and the
-- final guards are already installed; leave them untouched for that case.
DO $migration$
BEGIN
  IF to_regclass('public."SaleIdentity"') IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_attribute
       WHERE attrelid = 'public."CollectionRestrictionEvent"'::regclass
         AND attname = 'saleIdentityId' AND NOT attisdropped
     ) THEN
    EXECUTE $function$
      CREATE OR REPLACE FUNCTION settlement_guard.protect_collection_restriction_history()
      RETURNS trigger LANGUAGE plpgsql
      SET search_path = pg_catalog AS $body$
      DECLARE
        old_row jsonb;
        new_row jsonb;
        identity_id text;
        identity_matches boolean := false;
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          old_row := to_jsonb(OLD);
          new_row := to_jsonb(NEW);
          IF old_row ? 'saleIdentityId' AND new_row ? 'saleIdentityId'
             AND old_row->'saleIdentityId' = 'null'::jsonb
             AND new_row->>'saleIdentityId' IS NOT NULL
             AND new_row->>'saleIdentityId' = new_row->>'saleId'
             AND (new_row - 'saleIdentityId') IS NOT DISTINCT FROM (old_row - 'saleIdentityId')
             AND to_regclass('public."SaleIdentity"') IS NOT NULL THEN
            identity_id := new_row->>'saleIdentityId';
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM public."SaleIdentity" WHERE id = $1 AND "saleId" = $1)'
              INTO identity_matches USING identity_id;
            IF identity_matches THEN RETURN NEW; END IF;
          END IF;
        END IF;
        RAISE EXCEPTION 'Collection restriction history is immutable' USING ERRCODE = '23514';
      END;
      $body$;
    $function$;

    EXECUTE $function$
      CREATE OR REPLACE FUNCTION settlement_guard.protect_sale_correction_evidence()
      RETURNS trigger LANGUAGE plpgsql
      SET search_path = pg_catalog, public, pg_temp AS $body$
      DECLARE
        old_row jsonb;
        new_row jsonb;
        identity_id text;
        identity_matches boolean := false;
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          old_row := to_jsonb(OLD);
          new_row := to_jsonb(NEW);
          IF old_row ? 'saleIdentityId' AND new_row ? 'saleIdentityId'
             AND old_row->'saleIdentityId' = 'null'::jsonb
             AND new_row->>'saleIdentityId' IS NOT NULL
             AND new_row->>'saleIdentityId' = new_row->>'saleId'
             AND (new_row - 'saleIdentityId') IS NOT DISTINCT FROM (old_row - 'saleIdentityId')
             AND to_regclass('public."SaleIdentity"') IS NOT NULL THEN
            identity_id := new_row->>'saleIdentityId';
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM public."SaleIdentity" WHERE id = $1 AND "saleId" = $1)'
              INTO identity_matches USING identity_id;
            IF identity_matches THEN RETURN NEW; END IF;
          END IF;
        END IF;
        RAISE EXCEPTION 'Sale correction evidence is immutable' USING ERRCODE = '23514';
      END;
      $body$;
    $function$;

    EXECUTE $function$
      CREATE OR REPLACE FUNCTION settlement_guard.protect_completion_payment_evidence()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public, pg_temp AS $body$
      DECLARE
        sale_id text;
        parent record;
        old_row jsonb;
        new_row jsonb;
        identity_id text;
        identity_matches boolean := false;
      BEGIN
        IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
        IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;
        IF TG_OP = 'UPDATE'
           AND old_row ? 'saleIdentityId' AND new_row ? 'saleIdentityId'
           AND old_row->'saleIdentityId' = 'null'::jsonb
           AND new_row->>'saleIdentityId' IS NOT NULL
           AND new_row->>'saleIdentityId' = new_row->>'saleId'
           AND (new_row - 'saleIdentityId') IS NOT DISTINCT FROM (old_row - 'saleIdentityId')
           AND to_regclass('public."SaleIdentity"') IS NOT NULL THEN
          identity_id := new_row->>'saleIdentityId';
          EXECUTE 'SELECT EXISTS (SELECT 1 FROM public."SaleIdentity" WHERE id = $1 AND "saleId" = $1)'
            INTO identity_matches USING identity_id;
          IF identity_matches THEN RETURN NEW; END IF;
        END IF;

        FOR sale_id IN SELECT DISTINCT x FROM unnest(ARRAY[
          CASE WHEN TG_OP <> 'INSERT' THEN OLD."saleId" END,
          CASE WHEN TG_OP <> 'DELETE' THEN NEW."saleId" END
        ]) x WHERE x IS NOT NULL ORDER BY x LOOP
          PERFORM pg_advisory_xact_lock(hashtext('sale-lifecycle'), hashtext(sale_id));
          FOR parent IN SELECT p.id, p.status FROM public."SaleCancellationSettlement" p
            JOIN public."SaleCancellation" c ON c.id = p."cancellationId"
            WHERE c."saleId" = sale_id AND c.status IN ('SETTLEMENT_PENDING', 'COMPLETED')
          LOOP
            IF parent.status = 'COMPLETED' THEN
              RAISE EXCEPTION 'Completed cancellation payment evidence is immutable' USING ERRCODE = '55000';
            END IF;
            PERFORM settlement_guard.touch_parent(parent.id);
          END LOOP;
        END LOOP;
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END;
      $body$;
    $function$;
  END IF;
END;
$migration$;

COMMIT;
