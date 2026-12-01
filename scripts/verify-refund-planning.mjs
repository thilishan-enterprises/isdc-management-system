import assert from "node:assert/strict";

import { createHash } from "node:crypto";
import { historicalRefundScope } from "./settlement-read-historical-fixture.mjs";
import { verifyRefundManagement } from "./verify-refund-management.mjs";

export async function verifyRefundPlanning({ db, prepareApproved, read, invoke, unique, adminJar, staffJar,
  adminId, password, invariant, signInAnotherAdmin }) {
  const authAction = "authorizeSaleRefundRecipient";
  const planAction = "createSaleRefundPlan";
  let actionResponses = 0;
  const scope = await prepareApproved({ advance: "20", posted: "20", voided: "5" });
  const other = await prepareApproved({ advance: "40" });
  const racing = await prepareApproved({ advance: "10" });
  const canFit = await prepareApproved({ advance: "10" });
  const stale = await prepareApproved({ advance: "10", posted: "10" });
  const amendment = await prepareApproved({ advance: "10" });
  const legacy = await prepareApproved({ advance: "10" });
  await db.query(`INSERT INTO "SaleReturn" (id,"cancellationId","requestedByUserId","updatedAt")
    VALUES ($1,$2,$3,NOW())`,[unique("refund-unfinished-return"),scope.cancellationId,adminId]);
  await db.query(`INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address)
    VALUES ($1,$2,'Historical synthetic name','299999999991','0779999991','Synthetic')`,[unique("refund-snapshot"),scope.saleId]);

  const authInput = (target, extra={}) => ({ ...target, amount:"3.05", method:"CASH", recipient:"Réception — අනුමත",
    authorizationReason:"Synthetic alternate recipient", planIntentId:unique("intent"), idempotencyKey:unique("refund-auth"), ...extra });
  const planInput = (target, extra={}) => ({ ...target, amount:"4.00", method:"CASH", purpose:"Synthetic refund plan",
    recipient:{mode:"ORIGINAL_CUSTOMER"},idempotencyKey:unique("refund-plan"),...extra });
  const get = async (operation, payload, jar=adminJar) => {
    const {response,value}=await invoke(operation,payload,jar===false?undefined:jar);
    assert.equal(response.status,200);
    assert.equal(typeof value?.success,"boolean");
    actionResponses++;
    return value;
  };
  const auth = (payload,jar) => get(authAction,payload,jar);
  const plan = (payload,jar) => get(planAction,payload,jar);
  const summary = async target => (await read(target)).refunds;
  const state = async target => {
    const { rows:[row] } = await db.query(`SELECT to_jsonb(p) AS parent,
      (SELECT COALESCE(jsonb_agg(r ORDER BY r.id),'[]') FROM "SaleRefund" r WHERE r."settlementId"=p.id) AS refunds,
      (SELECT COALESCE(jsonb_agg(a ORDER BY a.id),'[]') FROM "SaleRefundRecipientAuthorization" a WHERE a."settlementId"=p.id) AS authorizations,
      (SELECT COALESCE(jsonb_agg(c ORDER BY c.id),'[]') FROM "SaleSettlementCommand" c WHERE c."settlementId"=p.id) AS commands,
      (SELECT COALESCE(jsonb_agg(a ORDER BY a.id),'[]') FROM "AuditLog" a WHERE a."afterData"->>'settlementId'=p.id
        AND a.action IN ('SALE_REFUND_PLAN_CREATED','SALE_REFUND_RECIPIENT_AUTHORIZED',
          'SALE_REFUND_PLAN_WITHDRAWN','SALE_REFUND_PLAN_REPLACED')) AS audits,
      (SELECT to_jsonb(r) FROM "SaleSettlementRevision" r WHERE r.id=p."currentApprovedRevisionId") AS revision
      FROM "SaleCancellationSettlement" p WHERE id=$1`,[target.settlementId]);
    return row;
  };
  const stable = row => {
    const parent={...row.parent};
    delete parent.reservationEpoch;
    return { parent, revision:row.revision };
  };
  const authorization = authInput(scope);
  const original = planInput(scope);
  for (const [operation,payload] of [[auth,authorization],[plan,original]]) {
    assert.equal((await operation(payload,false)).code,"FORBIDDEN");
    assert.equal((await operation({...payload,actorId:adminId})).code,"VALIDATION");
    assert.equal((await operation({...payload,saleId:other.saleId})).code,"NOT_FOUND");
    assert.equal((await operation({...payload,expectedRevisionVersion:1})).code,"VERSION_CONFLICT");
    for (const amount of ["0","-1","1.001","1e2"]) assert.equal((await operation({...payload,amount})).code,"VALIDATION");
    assert.equal((await operation({...payload,method:"CARD"})).code,"VALIDATION");
  }
  assert.equal((await auth({...authorization,adminPassword:password},staffJar)).code,"FORBIDDEN");
  assert.equal((await auth(authorization,staffJar)).code,"FORBIDDEN");
  assert.equal((await auth({...authorization,authorizationReason:" "})).code,"VALIDATION");
  assert.equal((await auth({...authorization,recipient:" "})).code,"VALIDATION");
  assert.equal((await plan({...original,purpose:" "})).code,"VALIDATION");
  assert.equal((await plan({...original,recipient:{mode:"ORIGINAL_CUSTOMER",name:"Forged"}})).code,"VALIDATION");
  assert.equal((await plan({...original,recipient:{mode:"AUTHORIZED_ALTERNATIVE",planIntentId:"missing"}})).code,"VALIDATION");
  await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1',[adminId]);
  try {
    assert.equal((await auth(authorization)).code,"FORBIDDEN");
    assert.equal((await plan(original)).code,"FORBIDDEN");
  } finally {
    await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1',[adminId]);
  }

  const originalInvariants=await invariant();
  const before=await state(scope), beforeFunds=await summary(scope);
  const authPair=await Promise.all([auth(authorization),auth(authorization)]);
  assert.equal(authPair.every(result=>result.success),true,JSON.stringify(authPair));
  assert.deepEqual(authPair.map(result=>result.replayed).sort(),[false,true]);
  assert.equal(authPair[0].authorizationId,authPair[1].authorizationId);
  const authorizationId=authPair[0].authorizationId;
  const afterAuth=await state(scope);
  assert.equal(afterAuth.parent.reservationEpoch,before.parent.reservationEpoch+1);
  assert.deepEqual(await summary(scope),beforeFunds);
  assert.equal(afterAuth.authorizations.length,1);
  assert.equal(afterAuth.refunds.length,0);
  assert.equal(afterAuth.commands.length,1);
  assert.equal(afterAuth.audits.length,1);
  assert.equal(afterAuth.authorizations[0].authorizedByUserId,adminId);
  assert.equal(afterAuth.authorizations[0].intentVersion,1);
  const {rows:[digest]}=await db.query(`SELECT settlement_guard.intent_digest(a)=a."intentDigest" AS matches
    FROM "SaleRefundRecipientAuthorization" a WHERE id=$1`,[authorizationId]);
  assert.equal(digest.matches,true);
  assert.deepEqual(await auth(authorization),{...authPair[0],replayed:true});
  assert.deepEqual(await state(scope),afterAuth);
  const secondAdmin = await signInAnotherAdmin();
  assert.equal((await auth(authorization,secondAdmin)).code,"IDEMPOTENCY_CONFLICT");
  for (const change of [{amount:"3.06"},{method:"BANK_TRANSFER"},{recipient:"Other"},{authorizationReason:"Other"},
    {planIntentId:"other"},{expectedRevisionVersion:1},other]) {
    assert.equal((await auth({...authorization,...change})).code,"IDEMPOTENCY_CONFLICT");
  }
  assert.equal((await auth({...authorization,idempotencyKey:unique("duplicate-intent")})).code,"INTENT_CONFLICT");

  const selected={mode:"AUTHORIZED_ALTERNATIVE",recipientAuthorizationId:authorizationId,planIntentId:authorization.planIntentId};
  assert.equal((await plan(planInput(other,{recipient:selected,amount:"3.05"}))).code,"INVALID_AUTHORIZATION");
  for (const change of [{amount:"3.06"},{method:"BANK_TRANSFER"},{recipient:{...selected,planIntentId:"mismatch"}}]) {
    assert.equal((await plan(planInput(scope,{recipient:selected,amount:"3.05",...change}),staffJar)).code,"INVALID_AUTHORIZATION");
  }
  const alternative=planInput(scope,{recipient:selected,amount:"3.05"});
  const competingAlternative={...alternative,idempotencyKey:unique("competing-recipient")};
  const competingConsumption=await Promise.all([plan(alternative,staffJar),plan(competingAlternative)]);
  const consumed=competingConsumption.find(result=>result.success);
  assert.ok(consumed,JSON.stringify(competingConsumption));
  assert.equal(competingConsumption.find(result=>!result.success)?.code,"AUTHORIZATION_CONSUMED");
  const winningReplay=competingConsumption[0].success ? await plan(alternative,staffJar) : await plan(competingAlternative);
  assert.deepEqual(winningReplay,{...consumed,replayed:true});
  assert.equal((await auth({...authorization,idempotencyKey:alternative.idempotencyKey})).success,false);
  assert.equal((await plan({...original,idempotencyKey:authorization.idempotencyKey})).code,"IDEMPOTENCY_CONFLICT");

  const originalPair=await Promise.all([plan(original),plan(original)]);
  assert.equal(originalPair.every(result=>result.success),true,JSON.stringify(originalPair));
  assert.deepEqual(originalPair.map(result=>result.replayed).sort(),[false,true]);
  assert.equal(originalPair[0].refundId,originalPair[1].refundId);
  const committed=originalPair[0];
  assert.equal(committed.refundVersion,1);
  assert.equal(committed.revisionVersion,3);
  const afterPlan=await state(scope);
  assert.deepEqual(await plan({...original,amount:"4.0"}),{...committed,replayed:true});
  assert.deepEqual(await state(scope),afterPlan);
  for (const change of [{amount:"4.01"},{method:"BANK_TRANSFER"},{purpose:"Other"},{expectedRevisionVersion:1},other]) {
    assert.equal((await plan({...original,...change})).code,"IDEMPOTENCY_CONFLICT");
  }
  assert.equal((await plan(original,staffJar)).code,"IDEMPOTENCY_CONFLICT");
  for (const jar of [adminJar,staffJar]) {
    assert.equal((await plan(planInput(other,{method:"BANK_TRANSFER"}),jar)).success,true);
    assert.equal((await plan(planInput(other),jar)).success,true);
  }
  const exact=await plan(planInput(scope,{amount:"32.95"}),staffJar);
  assert.equal(exact.success,true,JSON.stringify(exact));
  assert.equal((await plan(planInput(scope,{amount:"0.01"}))).code,"INSUFFICIENT_CAPACITY");
  assert.equal((await plan(planInput(scope,{recipient:selected,amount:"3.05"}))).code,"AUTHORIZATION_CONSUMED");
  // Authorization is permission, even while there is no free capacity.
  assert.equal((await auth(authInput(scope,{amount:"41.00"}))).success,true);
  const final=await state(scope);
  assert.deepEqual(stable(final),stable(before));
  assert.equal(final.refunds.length,3);
  assert.equal(final.audits.length,final.commands.length);
  assert.equal(final.parent.reservationEpoch,before.parent.reservationEpoch+final.commands.length);
  assert.ok(final.refunds.every(row=>row.status==="PLANNED"&&row.version===1&&row.reference===null&&row.paidAt===null&&row.initiatedAt===null));
  assert.equal(final.refunds.find(row=>row.id===committed.refundId).recipient,"Historical synthetic name");
  assert.equal(final.refunds.find(row=>row.id===consumed.refundId).recipientBasis,"AUTHORIZED_ALTERNATIVE");
  assert.ok((await state(other)).refunds.every(row=>row.recipientBasis==="LINKED_CUSTOMER_CURRENT"&&row.reference===null));
  assert.deepEqual(await summary(scope),{...beforeFunds,reserved:"40.00",unreserved:"0.00",operationalAvailable:"0.00"});
  assert.equal((await read(scope)).returns.ready,false);
  assert.deepEqual(await invariant(),originalInvariants);

  const adminIntent=authInput(other,{method:"BANK_TRANSFER"});
  const adminAuthorization=await auth(adminIntent);
  assert.equal(adminAuthorization.success,true);
  assert.equal((await plan(planInput(other,{method:adminIntent.method,amount:adminIntent.amount,recipient:{
    mode:"AUTHORIZED_ALTERNATIVE",recipientAuthorizationId:adminAuthorization.authorizationId,planIntentId:adminIntent.planIntentId,
  }}))).success,true);

  for (const [target,amount,successes,reserved] of [[racing,"6",1,"6.00"],[canFit,"5",2,"10.00"]]) {
    const results=await Promise.all([plan(planInput(target,{amount})),plan(planInput(target,{amount}),staffJar)]);
    assert.equal(results.filter(row=>row.success).length,successes,JSON.stringify(results));
    assert.ok(results.every(row=>row.success||row.code==="INSUFFICIENT_CAPACITY"));
    assert.equal((await summary(target)).reserved,reserved);
  }
  const raceKey=unique("global-refund-key");
  const conflicting=await Promise.all([auth(authInput(racing,{idempotencyKey:raceKey})),auth(authInput(canFit,{idempotencyKey:raceKey}))]);
  assert.equal(conflicting.filter(row=>row.success).length,1,JSON.stringify(conflicting));
  assert.equal(conflicting.find(row=>!row.success).code,"IDEMPOTENCY_CONFLICT");

  const oldAuthorization=authInput(stale), oldPlan=planInput(stale);
  const oldAuthorizationResult=await auth(oldAuthorization), oldPlanResult=await plan(oldPlan);
  assert.equal(oldAuthorizationResult.success,true);
  assert.equal(oldPlanResult.success,true);
  await db.query('UPDATE "Payment" SET id=$2 WHERE "saleId"=$1',[stale.saleId,unique("equal-total-payment")]);
  assert.equal((await auth(authInput(stale))).code,"STALE_FINANCIAL_EVIDENCE");
  assert.equal((await plan(planInput(stale))).code,"STALE_FINANCIAL_EVIDENCE");
  assert.deepEqual(await auth(oldAuthorization),{...oldAuthorizationResult,replayed:true});
  assert.deepEqual(await plan(oldPlan),{...oldPlanResult,replayed:true});
  await assert.rejects(db.query('UPDATE "Sale" SET status=\'WRITTEN_OFF\' WHERE id=$1',[legacy.saleId]), { code: "23514" });
  const historical = { ...historicalRefundScope("approved-ambiguous"),
    approvedRevisionId:"c3-legacy-approved-revision",expectedRevisionVersion:2 };
  assert.equal((await auth(authInput(historical))).code,"HISTORICAL_EVIDENCE");
  assert.equal((await plan(planInput(historical))).code,"HISTORICAL_EVIDENCE");

  // An amendment writer is deliberately absent in C.3. Establish the open state through guarded SQL.
  const previousIntent = authInput(amendment);
  const oldRevisionAuthorization = await auth(previousIntent);
  assert.equal(oldRevisionAuthorization.success,true);
  const draft=unique("refund-open-amendment");
  await db.query("BEGIN");
  try {
    await db.query(`INSERT INTO "SaleSettlementRevision" (id,"settlementId","revisionNumber","predecessorId",
      "advanceSnapshot","postedSnapshot","grossSnapshot","financialEvidence","financialDigest","capturedById","proposedById",
      "amendmentReason","amendmentRequestedById","amendmentRequestedAt","updatedAt")
      SELECT $2,"settlementId",2,id,"advanceSnapshot","postedSnapshot","grossSnapshot","financialEvidence","financialDigest",
        $3,$3,'Synthetic pending amendment',$3,NOW(),NOW() FROM "SaleSettlementRevision" WHERE id=$1`,
    [amendment.approvedRevisionId,draft,adminId]);
    await db.query(`INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion",
      "idempotencyKey","payloadDigest","settlementId","predecessorRevisionId")
      VALUES ($1::text,'OPEN_AMENDMENT',$2,$3,3,1,$1::text,repeat('a',64),$4,$5)`,
    [unique("refund-open-command"),adminId,draft,amendment.settlementId,amendment.approvedRevisionId]);
    await db.query("COMMIT");
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  assert.equal((await auth(authInput(amendment))).code,"OPEN_AMENDMENT");
  assert.equal((await plan(planInput(amendment))).code,"OPEN_AMENDMENT");
  const proposalDigest = createHash("sha256").update(JSON.stringify({
    version:1,operation:"PROPOSE",actorId:adminId,saleId:amendment.saleId,cancellationId:amendment.cancellationId,
    settlementId:amendment.settlementId,revisionId:draft,expectedVersion:1,
    proposal:{proposedRetainedAmount:"0.00",retentionReason:null,supportingReference:null},
  })).digest("hex");
  await db.query("BEGIN");
  try {
    await db.query('UPDATE "SaleSettlementRevision" SET version=2,"proposedAt"=NOW() WHERE id=$1',[draft]);
    await db.query(`INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion","idempotencyKey","payloadDigest")
      VALUES ($1::text,'PROPOSE',$2,$3,1,2,$1::text,$4)`,[unique("c3-fixture-proposal"),adminId,draft,proposalDigest]);
    await db.query(`UPDATE "SaleSettlementRevision" SET status='APPROVED',version=3,
      "approvedRetainedAmount"=0,"approvedById"=$2,"approvedAt"=NOW() WHERE id=$1`,[draft,adminId]);
    await db.query(`UPDATE "SaleCancellationSettlement" SET "currentApprovedRevisionId"=$2,
      "retentionApprovedByUserId"=$3,"retentionApprovedAt"=NOW() WHERE id=$1`,[amendment.settlementId,draft,adminId]);
    await db.query(`INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion",
      "idempotencyKey","payloadDigest","settlementId","predecessorRevisionId")
      VALUES ($1::text,'APPROVE_AMENDMENT',$2,$3,2,3,$1::text,repeat('a',64),$4,$5)`,
    [unique("c3-fixture-amendment-approval"),adminId,draft,amendment.settlementId,amendment.approvedRevisionId]);
    await db.query("COMMIT");
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  assert.equal((await plan(planInput({...amendment,approvedRevisionId:draft},{amount:previousIntent.amount,recipient:{
    mode:"AUTHORIZED_ALTERNATIVE",recipientAuthorizationId:oldRevisionAuthorization.authorizationId,
    planIntentId:previousIntent.planIntentId,
  }}),staffJar)).code,"INVALID_AUTHORIZATION");
  assert.deepEqual(await auth(previousIntent),{...oldRevisionAuthorization,replayed:true});

  // A later guarded withdrawal must not rewrite the original creation result.
  await db.query("BEGIN");
  try {
    await db.query(`UPDATE "SaleRefund" SET status='WITHDRAWN',version=2,"terminalByUserId"=$2,"terminalAt"=NOW(),
      "terminalReason"='Synthetic replay fixture' WHERE id=$1`,[committed.refundId,adminId]);
    await db.query(`INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion",
      "idempotencyKey","payloadDigest","settlementId","targetRefundId","expectedRefundVersion","resultRefundVersion")
      VALUES ($1::text,'WITHDRAW_REFUND_PLAN',$2,$3,3,3,$1::text,repeat('a',64),$4,$5,1,2)`,
    [unique("refund-withdraw-command"),adminId,scope.approvedRevisionId,scope.settlementId,committed.refundId]);
    await db.query("COMMIT");
  } catch (error) { await db.query("ROLLBACK"); throw error; }
  const later=await state(scope);
  assert.deepEqual(await plan(original),{...committed,replayed:true});
  assert.deepEqual(await state(scope),later);

  const rollback=await prepareApproved({advance:"50"});
  const authorized=authInput(rollback);
  const result=await auth(authorized);
  assert.equal(result.success,true);
  const consumingPlan=planInput(rollback,{amount:authorized.amount,recipient:{
    mode:"AUTHORIZED_ALTERNATIVE",recipientAuthorizationId:result.authorizationId,planIntentId:authorized.planIntentId,
  }});
  for (const [table,field,event,operation] of [
    ["AuditLog","action","SALE_REFUND_RECIPIENT_AUTHORIZED",()=>auth(authInput(rollback))],
    ["SaleSettlementCommand","operation","AUTHORIZE_REFUND_RECIPIENT",()=>auth(authInput(rollback))],
    ["AuditLog","action","SALE_REFUND_PLAN_CREATED",()=>plan(consumingPlan)],
    ["SaleSettlementCommand","operation","CREATE_REFUND_PLAN",()=>plan(consumingPlan)],
  ]) {
    const snapshot=await state(rollback);
    await db.query(`CREATE FUNCTION reject_c3_test_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic C.3 write failure'; END $$;
      CREATE TRIGGER reject_c3_test_write BEFORE INSERT ON "${table}" FOR EACH ROW
      WHEN (NEW."${field}" = '${event}') EXECUTE FUNCTION reject_c3_test_write();`);
    try {
      assert.equal((await operation()).code,"UNAVAILABLE");
      assert.deepEqual(await state(rollback),snapshot);
    } finally {
      await db.query(`DROP TRIGGER reject_c3_test_write ON "${table}"; DROP FUNCTION reject_c3_test_write()`);
    }
  }
  const beforeRetry = await state(rollback);
  await db.query(`CREATE FUNCTION reject_c3_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Refund evidence is unsupported or exceeds the approved obligation'
      USING ERRCODE='23514', CONSTRAINT='Settlement_refund_capacity'; END $$;
    CREATE TRIGGER reject_c3_capacity BEFORE INSERT ON "SaleRefund" FOR EACH ROW EXECUTE FUNCTION reject_c3_capacity();`);
  try {
    assert.equal((await plan(consumingPlan)).code,"INSUFFICIENT_CAPACITY");
    assert.deepEqual(await state(rollback),beforeRetry);
  } finally {
    await db.query('DROP TRIGGER reject_c3_capacity ON "SaleRefund"; DROP FUNCTION reject_c3_capacity()');
  }
  await db.query(`CREATE SEQUENCE c3_test_retry_count;
    CREATE FUNCTION retry_c3_test_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM nextval('c3_test_retry_count'); RAISE EXCEPTION 'Synthetic serialization failure' USING ERRCODE='40001'; END $$;
    CREATE TRIGGER retry_c3_test_write BEFORE INSERT ON "AuditLog" FOR EACH ROW
      WHEN (NEW.action='SALE_REFUND_PLAN_CREATED') EXECUTE FUNCTION retry_c3_test_write();`);
  try {
    assert.equal((await plan(consumingPlan)).code,"UNAVAILABLE");
    assert.equal((await db.query("SELECT last_value::int AS n FROM c3_test_retry_count")).rows[0].n,3);
    assert.deepEqual(await state(rollback),beforeRetry);
  } finally {
    await db.query(`DROP TRIGGER retry_c3_test_write ON "AuditLog";
      DROP FUNCTION retry_c3_test_write(); DROP SEQUENCE c3_test_retry_count`);
  }
  assert.equal((await plan(consumingPlan,staffJar)).success,true);
  console.log(`PASS authenticated C.3 recipient authorization, planning, replay, isolation, and rollback (${actionResponses} action responses)`);
  await verifyRefundManagement({ db, get, plan, auth, authInput, planInput, prepareApproved, unique, state, stable,
    summary, invariant, adminId, staffJar, secondAdmin, stale, staleRefundId: oldPlanResult.refundId, historical });
}
