import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const migration = readFileSync(join(process.cwd(), "prisma/migrations/20261220110000_integrate_sale_vehicle_lifecycle/migration.sql"), "utf8");

test("forward cancellation replacement takes operation lock before sale lock and keeps exact replay read-only", () => {
  const operationLock = migration.indexOf("hashtext('sale-vehicle-operation')");
  const saleLock = migration.indexOf("hashtext('sale-lifecycle')");
  const replaySelect = migration.indexOf("FROM settlement_guard.cancellation_completion WHERE request_key=p_key");
  const replayReturn = migration.indexOf("RETURN jsonb_build_object('success',true,'replayed',true)");
  const review = migration.indexOf("review := settlement_guard.review_cancellation_completion");
  const eventInsert = migration.indexOf('INSERT INTO public."SaleVehicleEvent"');
  assert.ok(operationLock >= 0 && operationLock < saleLock);
  assert.ok(saleLock < replaySelect && replaySelect < replayReturn && replayReturn < review && review < eventInsert);
});

test("cancellation migration uses fixed compact event digest and mutates only the exact active linked source", () => {
  assert.match(migration, /to_json\('SALE_VEHICLE_OPERATION_V1'::text\)::text[\s\S]*to_json\(operation_key\)::text[\s\S]*to_json\('SALE_CANCELLED'::text\)::text[\s\S]*to_json\(p_sale\)::text[\s\S]*to_json\(association\.version\)::text[\s\S]*to_json\(p_actor\)::text[\s\S]*to_json\(p_cancel\)::text/);
  assert.match(migration, /IF prior_event\."newDriverLinkageState"='LINKED' THEN/);
  assert.match(migration, /WHERE id=source_context\.source_row_id AND "sourceType"='SALES' AND "sourceId"=source_context\.source_id[\s\S]*AND "vehicleDayId"=source_context\.vehicle_day_id AND "isActive"=TRUE/);
  assert.match(migration, /deactivated_source_event_id := source_context\.event_id/);
  assert.match(migration, /IF has_created_parent AND NOT has_active_sources THEN/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION settlement_guard\.complete_sale_cancellation/);
  assert.doesNotMatch(migration, /SALE_VEHICLE_WRITES_ENABLED/);
});
