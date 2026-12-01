BEGIN;

-- Protect the original invoker guards from caller-controlled relation lookup.
-- Pin pg_temp last so a temporary table cannot shadow financial evidence.
ALTER FUNCTION public.guard_settlement_revision()
  SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.guard_settlement_projection()
  SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.require_settlement_approval_projection()
  SET search_path = pg_catalog, public, pg_temp;

COMMIT;
