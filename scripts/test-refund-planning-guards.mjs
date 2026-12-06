import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cp, copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Client } from "pg";
import { connectVerifiedRefundTestDatabase, readRefundPreflight } from "./refund-planning-preflight.mjs";

const db = await connectVerifiedRefundTestDatabase();
const runAdversarial = process.argv.includes("--adversarial");
const root = "prisma/migrations";
const names = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
assert.equal(names.length, 38);
assert.deepEqual(names.slice(18, 27), [
  "20261127100000_add_refund_execution_structure",
  "20261127101000_guard_refund_execution_foundation",
  "20261128100000_guard_cash_refund_transitions",
  "20261128110000_guard_refund_return_exceptions",
  "20261128120000_guard_refund_reference_channels",
  "20261128130000_guard_refund_incident_resolution",
  "20261128140000_guard_refund_recovery_clearance",
  "20261128150000_guard_verified_no_movement_amendment",
  "20261129100000_guard_sale_cancellation_completion",
]);
assert.deepEqual(names.slice(27), [
  "20261201120000_add_collection_recording",
  "20261201180000_add_sale_collection_restrictions",
  "20261203180000_add_inventory_movement_types",
  "20261203181000_add_products_inventory_management",
  "20261203190000_add_inventory_costing",
  "20261205100000_add_employee_operations",
  "20261206100000_add_deferred_inventory",
  "20261206110000_add_product_registration_order",
  "20261206120000_add_sales_commission_sources",
  "20261206130000_add_employee_employment_periods",
  "20261206140000_add_employee_commission_adjustments",
]);
const deploy = config => execFileSync(process.execPath,
  ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", config], {
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL }, stdio: "inherit", timeout: 120_000,
  });
const applied = async () => (await db.query(`SELECT count(*)::int AS n FROM "_prisma_migrations"
  WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)).rows[0].n;
const digest = data => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const roleAdmin = "guard-admin";
const staff = "guard-staff";
const ids = n => ({ sale: `guard-sale-${n}`, cancellation: `guard-cancellation-${n}`, parent: `guard-parent-${n}`, revision: `guard-revision-${n}` });
let sequence = 0;
let rejectedCases = 0;
let concurrencyCases = 0;
const key = () => `guard-key-${++sequence}`;
const recipient = "Synthetic refund customer";

async function historicalSchema(migrationCount) {
  const temp = resolve(tmpdir());
  const stage = resolve(await mkdtemp(join(temp, "isdc-refund-guards-")));
  assert.equal(dirname(stage), temp);
  assert.ok(basename(stage).startsWith("isdc-refund-guards-"));
  try {
    await mkdir(join(stage, "migrations"));
    await copyFile(join(root, "migration_lock.toml"), join(stage, "migrations", "migration_lock.toml"));
    for (const name of names.slice(0,migrationCount)) await cp(join(root,name),join(stage,"migrations",name),{recursive:true});
    await copyFile("prisma/schema.prisma",join(stage,"schema.prisma"));
    const config = join(stage,"prisma.config.ts");
    await writeFile(config, 'export default { schema:"./schema.prisma", migrations:{ path:"./migrations" }, datasource:{ url:process.env.DATABASE_URL } };\n');
    deploy(config);
  } finally {
    await rm(stage,{recursive:true,force:true});
  }
}

async function transaction(client, work, isolation = "READ COMMITTED") {
  await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
  try {
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function fixture(n, { snapshot = false, gross = "100.00" } = {}) {
  const scope = ids(n);
  await transaction(db, async c => {
    await c.query(`INSERT INTO "Sale" (id,"billNumber","customerId","totalAmount","advancePayment","updatedAt")
      VALUES ($1,$2,'guard-customer',GREATEST(200,$3::numeric),$3,NOW())`,[scope.sale,String(9000+n),gross]);
    if (snapshot) await c.query(`INSERT INTO "SaleCustomerSnapshot" (id,"saleId","fullName",nic,mobile,address)
      VALUES ($1,$2,'Sale-time customer','299999999999','0779999999','Synthetic')`,[`snapshot-${n}`,scope.sale]);
    await c.query(`INSERT INTO "SaleCancellation" (id,"saleId",status,reason,"requestedByUserId","approvedByUserId","approvedAt",
      "originalSaleStatus","originalSaleUpdatedAt","grossReceivedSnapshot","updatedAt")
      VALUES ($1,$2,'SETTLEMENT_PENDING','Synthetic cancellation',$3,$3,NOW(),'ACTIVE',NOW(),$4,NOW())`,
    [scope.cancellation,scope.sale,roleAdmin,gross]);
    await c.query(`INSERT INTO "SaleCancellationSettlement" (id,"cancellationId","grossReceived","updatedAt")
      VALUES ($1,$2,$3,NOW())`,[scope.parent,scope.cancellation,gross]);
    await revision(c,scope,scope.revision,1,null,gross);
    await c.query(`UPDATE "SaleSettlementRevision" SET status='APPROVED',version=2,
      "approvedRetainedAmount"=0,"approvedById"=$2,"approvedAt"=NOW() WHERE id=$1`,[scope.revision,roleAdmin]);
    await project(c,scope,scope.revision);
  });
  return scope;
}

async function project(client, scope, revisionId) {
  await client.query(`UPDATE "SaleCancellationSettlement" p SET "currentApprovedRevisionId"=r.id,
    "grossReceived"=r."grossSnapshot","approvedRetainedAmount"=r."approvedRetainedAmount",
    "retentionReason"=r."approvedReason","retentionApprovedByUserId"=r."approvedById","retentionApprovedAt"=r."approvedAt"
    FROM "SaleSettlementRevision" r WHERE p.id=$1 AND r.id=$2`,[scope.parent,revisionId]);
}

async function revision(c, scope, id, number, predecessor = null, gross = "100.00") {
  const evidence = { version: 1, saleId: scope.sale, advance: gross, payments: [] };
  await c.query(`INSERT INTO "SaleSettlementRevision" (id,"settlementId","revisionNumber","predecessorId",
    "advanceSnapshot","postedSnapshot","grossSnapshot","financialEvidence","financialDigest","capturedById","proposedById",
    "amendmentReason","amendmentRequestedById","amendmentRequestedAt","updatedAt")
    VALUES ($1,$2,$3,$4,$8,0,$8,$5,$6,$7,$7,
      CASE WHEN $4::text IS NOT NULL THEN 'Synthetic amendment' END,
      CASE WHEN $4::text IS NOT NULL THEN $7::text END,CASE WHEN $4::text IS NOT NULL THEN NOW() END,NOW())`,
  [id,scope.parent,number,predecessor,evidence,digest(evidence),roleAdmin,gross]);
}

async function command(c, scope, operation, options = {}) {
  const k = options.key ?? key();
  await c.query(`INSERT INTO "SaleSettlementCommand" (id,operation,"actorId","revisionId","expectedVersion","resultVersion",
    "idempotencyKey","payloadDigest","settlementId","predecessorRevisionId","targetRefundId","resultRefundId",
    "recipientAuthorizationId","expectedRefundVersion","resultRefundVersion")
    VALUES ($1::text,$2,$3,$4,$5,$6,$1::text,$7,$8,$9,$10,$11,$12,$13,$14)`,[
    k,operation,options.actor??roleAdmin,options.revision??scope.revision,options.expectedVersion??2,options.resultVersion??2,
    options.digest??"a".repeat(64),operation==="PROPOSE"?null:scope.parent,options.predecessor??null,options.target??null,options.result??null,
    options.authorization??null,options.expectedRefundVersion??null,options.resultRefundVersion??null,
  ]);
}

async function plan(c,scope, amount, options = {}) {
  const id = options.id ?? key();
  const owner = options.actor ?? staff;
  await c.query(`INSERT INTO "SaleRefund" (id,"settlementId","approvedRevisionId",amount,method,recipient,
    "idempotencyKey","requestedByUserId","recipientBasis","recipientAuthorizationId","authorizedPlanIntentId",
    "replacesRefundId",purpose,version,"updatedAt")
    VALUES ($1::text,$2,$3,$4,$5,$6,$1::text,$7,$8,$9,$10,$11,'Synthetic plan',$12,NOW())`,[
    id,scope.parent,options.revision??scope.revision,amount,options.method??"CASH",options.recipient??recipient,
    owner,options.basis??"LINKED_CUSTOMER_CURRENT",options.authorization??null,options.intent??null,
    options.replaces??null,options.version??1,
  ]);
  if (!options.omitCommand) await command(c,scope,options.replaces?"REPLACE_REFUND_PLAN":"CREATE_REFUND_PLAN",{
    key:id,actor:owner,result:id,resultRefundVersion:1,target:options.replaces,
    expectedRefundVersion:options.replaces?1:null,authorization:options.authorization,
    expectedVersion:options.revisionVersion??2,resultVersion:options.revisionVersion??2,
  });
  return id;
}

async function terminate(c, id, status, superseding = null) {
  await c.query(`UPDATE "SaleRefund" SET status=$2,version=version+1,"terminalByUserId"=$3,
    "terminalAt"=NOW(),"terminalReason"='Synthetic transition',"supersededByRevisionId"=$4 WHERE id=$1`,[id,status,roleAdmin,superseding]);
}
async function state(scope) {
  return (await db.query(`SELECT to_jsonb(p) AS parent,
    (SELECT COALESCE(jsonb_agg(r ORDER BY r.id),'[]') FROM "SaleRefund" r WHERE r."settlementId"=p.id) AS refunds,
    (SELECT COALESCE(jsonb_agg(r ORDER BY r.id),'[]') FROM "SaleSettlementRevision" r WHERE r."settlementId"=p.id) AS revisions,
    (SELECT COALESCE(jsonb_agg(c ORDER BY c.id),'[]') FROM "SaleSettlementCommand" c
      JOIN "SaleSettlementRevision" r ON r.id=c."revisionId" WHERE r."settlementId"=p.id) AS commands,
    (SELECT COALESCE(jsonb_agg(a ORDER BY a.id),'[]') FROM "SaleRefundRecipientAuthorization" a WHERE a."settlementId"=p.id) AS authorizations,
    (SELECT COALESCE(jsonb_agg(v ORDER BY v.id),'[]') FROM "SaleRefundReversal" v
      JOIN "SaleRefund" r ON r.id=v."refundId" WHERE r."settlementId"=p.id) AS reversals
    FROM "SaleCancellationSettlement" p WHERE p.id=$1`,[scope.parent])).rows[0];
}
const rejected = async (label, scope, work, code="23514") => {
  const before = await state(scope);
  try {
    await assert.rejects(transaction(db,work),typeof code==="string"?{code}:code);
    assert.deepEqual(await state(scope),before);
    rejectedCases++;
  } catch (error) { throw new Error(label,{cause:error}); }
};

async function open(c,scope,number,predecessorVersion=2) {
  const draft = `${scope.revision}-amend-${number}`;
  await revision(c,scope,draft,number,scope.revision);
  await command(c,scope,"OPEN_AMENDMENT",{ revision:draft, predecessor:scope.revision,expectedVersion:predecessorVersion,resultVersion:1 });
  return draft;
}

async function proposeAmendment(c,scope,draft,retained) {
  const proposal = { proposedRetainedAmount:retained,retentionReason:"Synthetic reason",supportingReference:"Synthetic agreement" };
  await c.query(`UPDATE "SaleSettlementRevision" SET version=2,"proposedRetainedAmount"=$2,"proposedReason"=$3,
    "proposedReference"=$4,"proposedById"=$5,"proposedAt"=NOW() WHERE id=$1`,
  [draft,retained,proposal.retentionReason,proposal.supportingReference,roleAdmin]);
  await command(c,scope,"PROPOSE",{revision:draft,expectedVersion:1,resultVersion:2,
    digest:digest({version:1,operation:"PROPOSE",actorId:roleAdmin,saleId:scope.sale,cancellationId:scope.cancellation,
      settlementId:scope.parent,revisionId:draft,expectedVersion:1,proposal})});
}
async function approveAmendment(c,scope,draft,skipCommand=false) {
  await c.query(`UPDATE "SaleSettlementRevision" SET status='APPROVED',version=3,"approvedById"=$2,"approvedAt"=NOW(),
    "approvedRetainedAmount"="proposedRetainedAmount","approvedReason"="proposedReason","approvedReference"="proposedReference"
    WHERE id=$1`,[draft,roleAdmin]);
  await project(c,scope,draft);
  if (!skipCommand) await command(c,scope,"APPROVE_AMENDMENT",{revision:draft,predecessor:scope.revision,resultVersion:3});
}

async function authorizeRecipient(c,scope,options={}) {
  const id=options.id??key(), intent=options.intent??key(), amount=options.amount??"5.00";
  const label=options.label??"Réception — අනුමත";
  const method=options.method??"CASH", actor=options.actor??roleAdmin;
  await c.query(`INSERT INTO "SaleRefundRecipientAuthorization"
    (id,"settlementId","approvedRevisionId","planIntentId","intentVersion","intentDigest",recipient,amount,method,reason,"authorizedByUserId")
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Synthetic authorization',$10)`,
  [id,scope.parent,scope.revision,intent,options.version??1,
    options.digest??digest([1,scope.parent,scope.revision,amount,method,label,intent]),label,amount,method,actor]);
  if (!options.omitCommand) await command(c,scope,"AUTHORIZE_REFUND_RECIPIENT",{authorization:id,actor,key:options.commandKey,
    expectedVersion:options.commandVersion??options.revisionVersion??2,resultVersion:options.commandVersion??options.revisionVersion??2});
  return {authorization:id,intent,recipient:label,basis:"AUTHORIZED_ALTERNATIVE",method};
}

const totals = async (scope) => (await db.query(`SELECT disbursed::text,reversed::text,(disbursed-reversed)::text AS net,
  reserved::text, invalid, executed, legacy FROM settlement_guard.refund_evidence($1)`,[scope.parent])).rows[0];

async function withdraw(c,scope,id) {
  await terminate(c,id,"WITHDRAWN");
  await command(c,scope,"WITHDRAW_REFUND_PLAN",{target:id,expectedRefundVersion:1,resultRefundVersion:2});
}

async function discard(c,scope,id) {
  await c.query(`UPDATE "SaleSettlementRevision" SET status='DISCARDED',version=2,"discardedById"=$2,
    "discardedAt"=NOW(),"discardReason"='Synthetic discard' WHERE id=$1`,[id,roleAdmin]);
  await command(c,scope,"DISCARD_AMENDMENT",{revision:id,predecessor:scope.revision,expectedVersion:1,resultVersion:2});
}

async function replace(c,scope,id,amount) {
  await terminate(c,id,"SUPERSEDED");
  return plan(c,scope,amount,{actor:roleAdmin,replaces:id});
}

async function epochBoundary(scope) {
  await transaction(db,c=>plan(c,scope,"1.00"));
  const role = `refund_guard_probe_${process.pid}`;
  await db.query(`CREATE ROLE ${role} NOLOGIN`);
  try {
    await db.query(`GRANT USAGE ON SCHEMA settlement_guard TO ${role};
      GRANT SELECT, UPDATE ON "SaleCancellationSettlement" TO ${role};
      GRANT SELECT ON "SaleSettlementRevision" TO ${role};
      GRANT INSERT ON "SaleRefund", "SaleSettlementCommand" TO ${role}`);
    const restricted = work => async c => {
      await c.query(`SET LOCAL ROLE ${role}`);
      await work(c);
    };
    for (const expression of ['"reservationEpoch"+1',"0","-1"]) {
      await rejected(`restricted epoch mutation ${expression}`,scope,restricted(async c=>{
        await c.query("SELECT set_config('settlement_guard.epoch_ticket','synthetic',true)");
        await c.query(`UPDATE "SaleCancellationSettlement" SET "reservationEpoch"=${expression} WHERE id=$1`,[scope.parent]);
      }),{code:"55000",message:"Reservation epoch changes are internal"});
    }
    await rejected("restricted helper execution",scope,restricted(c=>c.query("SELECT settlement_guard.touch_parent($1)",[scope.parent])),"42501");
    await rejected("restricted ticket insertion",scope,restricted(c=>c.query(`INSERT INTO settlement_guard.epoch_ticket
      VALUES (pg_current_xact_id(),pg_backend_pid(),$1,0)`,[scope.parent])),"42501");
    await rejected("restricted movement ticket insertion",scope,restricted(c=>c.query(`
      INSERT INTO settlement_guard.cash_command_ticket
      VALUES (pg_current_xact_id(),pg_backend_pid(),'synthetic-refund',NULL,'synthetic-command')`)),"42501");
    await rejected("restricted bank namespace mutation",scope,restricted(c=>c.query(`
      SELECT settlement_guard.configure_refund_namespace('BANK','test','test','acct_synthetic_forbidden','****0000',true)
    `)),"42501");
    await rejected("restricted refund command execution",scope,restricted(c=>c.query(`
      SELECT settlement_guard.apply_cash_refund('actor','sale','cancel','parent','revision','refund',
        'synthetic-key','CLAIM_REFUND_EXECUTION',1,1,NULL,NULL,'{}')
    `)),"42501");
    await rejected("restricted recovery command execution",scope,restricted(c=>c.query(`
      SELECT settlement_guard.apply_refund_recovery('actor','sale','cancel','parent','revision','refund',
        'synthetic-key','CLAIM_REFUND_RECOVERY',1,1,NULL,NULL,'{}')
    `)),"42501");
    const before = await state(scope);
    await transaction(db,restricted(async c=>{
      await c.query('CREATE TEMP TABLE "SaleCancellationSettlement" (id text) ON COMMIT DROP');
      await c.query('CREATE TEMP TABLE "User" (id text) ON COMMIT DROP');
      await c.query('CREATE TEMP TABLE "SaleSettlementRevision" (LIKE public."SaleSettlementRevision") ON COMMIT DROP');
      await c.query(`UPDATE public."SaleCancellationSettlement" SET "approvedRetainedAmount"="approvedRetainedAmount"
        WHERE id=$1`,[scope.parent]);
      const id=key();
      await c.query(`INSERT INTO public."SaleRefund" (id,"settlementId","approvedRevisionId",amount,method,recipient,
        "idempotencyKey","requestedByUserId","recipientBasis",purpose,version,"updatedAt")
        VALUES ($1::text,$2,$3,1,'CASH',$4,$1::text,$5,'LINKED_CUSTOMER_CURRENT','Synthetic',1,NOW())`,
      [id,scope.parent,scope.revision,recipient,staff]);
      await c.query(`INSERT INTO public."SaleSettlementCommand"
        (id,operation,"actorId","revisionId","expectedVersion","resultVersion","idempotencyKey","payloadDigest","settlementId","resultRefundId","resultRefundVersion")
        VALUES ($1::text,'CREATE_REFUND_PLAN',$2,$3,2,2,$1::text,repeat('a',64),$4,$1::text,1)`,
      [id,staff,scope.revision,scope.parent]);
    }));
    const after = await state(scope);
    assert.equal(after.parent.reservationEpoch,before.parent.reservationEpoch+1);
    assert.deepEqual({...after.parent,reservationEpoch:before.parent.reservationEpoch},before.parent);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM settlement_guard.epoch_ticket")).rows[0].n,0);
  } finally {
    await db.query(`REVOKE USAGE ON SCHEMA settlement_guard FROM ${role};
      REVOKE SELECT, UPDATE ON "SaleCancellationSettlement" FROM ${role};
      REVOKE SELECT ON "SaleSettlementRevision" FROM ${role};
      REVOKE INSERT ON "SaleRefund", "SaleSettlementCommand" FROM ${role};
      DROP ROLE ${role}`);
  }
}

async function orderedRace(first,second,expected,isolation="READ COMMITTED") {
  const clients=[new Client({connectionString:process.env.TEST_DATABASE_URL,query_timeout:15_000}),
    new Client({connectionString:process.env.TEST_DATABASE_URL,query_timeout:15_000})];
  const [a,b]=clients;
  let outcome;
  try {
    for (const c of clients) { await c.connect(); await c.query(`BEGIN ISOLATION LEVEL ${isolation}`); }
    if (isolation!=="READ COMMITTED") await b.query('SELECT count(*) FROM "SaleCancellationSettlement"');
    await first(a);
    outcome=second(b).then(()=>b.query("COMMIT")).then(()=>null,error=>error);
    const deadline=Date.now()+5_000;
    let blocked=false;
    while (Date.now()<deadline) {
      const {rows:[probe]}=await db.query("SELECT $1::int=ANY(pg_blocking_pids($2)) AS blocked",[a.processID,b.processID]);
      if (probe.blocked) { blocked=true; break; }
      await new Promise(done=>setTimeout(done,10));
    }
    assert.equal(blocked,true,"The contender must encounter a real PostgreSQL lock wait");
    await a.query("COMMIT");
    const error=await outcome;
    assert.equal(error?.code??null,expected);
    if (error) await b.query("ROLLBACK");
    concurrencyCases++;
  } finally {
    await a.end();
    await outcome;
    await b.end();
  }
}

async function directSqlDeadlock(scope) {
  const target=await transaction(db,c=>plan(c,scope,"10.00"));
  const before=await state(scope);
  const clients=Array.from({length:2},()=>new Client({connectionString:process.env.TEST_DATABASE_URL,query_timeout:15_000}));
  const [a,b]=clients;
  const commitWithdrawal=async client=>{
    try {
      await withdraw(client,scope,target);
      await client.query("COMMIT");
      return null;
    } catch (error) {
      await client.query("ROLLBACK");
      return error.code;
    }
  };
  let blockedWithdrawal;
  try {
    for (const client of clients) {
      await client.connect();
      await client.query("BEGIN");
    }
    await a.query("SELECT pg_advisory_xact_lock(hashtext('sale-lifecycle'),hashtext($1))",[scope.sale]);
    await a.query('SELECT id FROM "SaleCancellationSettlement" WHERE id=$1 FOR UPDATE',[scope.parent]);
    await b.query('SELECT id FROM "SaleRefund" WHERE id=$1 FOR UPDATE',[target]);
    blockedWithdrawal=commitWithdrawal(b);
    const deadline=Date.now()+5_000;
    let waiting=false;
    while (Date.now()<deadline) {
      const {rows:[probe]}=await db.query("SELECT $1::int=ANY(pg_blocking_pids($2)) AS waiting",[a.processID,b.processID]);
      if (probe.waiting) { waiting=true; break; }
      await new Promise(done=>setTimeout(done,10));
    }
    assert.equal(waiting,true);
    const outcomes=await Promise.all([commitWithdrawal(a),blockedWithdrawal]);
    assert.equal(outcomes.filter(code=>code==="40P01").length,1);
    assert.equal(outcomes.filter(code=>code===null).length,1);
    const after=await state(scope);
    assert.equal(after.parent.reservationEpoch,before.parent.reservationEpoch+1);
    assert.equal(after.commands.length,before.commands.length+1);
    assert.equal(after.refunds[0].status,"WITHDRAWN");
    assert.equal((await totals(scope)).reserved,"0");
    concurrencyCases++;
  } finally {
    await a.end();
    await blockedWithdrawal;
    await b.end();
  }
}

async function adversarial() {
  await import("./tsx-userinfo-fallback.mjs");
  const {register} = await import("tsx/cjs/api");
  const tsx=register({namespace:"refund-guard-parity"});
  const {calculateSettlementFinancials}=tsx.require("../src/lib/sale-settlement-financials.ts",import.meta.url);
  const historical=ids(1);
  const beforeHistory=await state(historical);
  const historicalAmounts=(await db.query(`SELECT r.id,r.status,r.amount::text,r."initiatedAt",r."paidAt",
    r."confirmedByUserId",r."failedAt",r."failureReason",COALESCE(v.rows,'[]') AS reversals
    FROM "SaleRefund" r LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',v.id,'amount',v.amount::text)) AS rows
      FROM "SaleRefundReversal" v WHERE v."refundId"=r.id
    ) v ON true WHERE r."settlementId"=$1`,[historical.parent])).rows;
  const historicParity=calculateSettlementFinancials({advance:"100.00",payments:[],retained:"0.00",refunds:historicalAmounts});
  const historicSql=await totals(historical);
  assert.deepEqual([historicParity.disbursed,historicParity.reversed,historicParity.net,historicParity.reserved].map(value=>value.toFixed(2)),
    [historicSql.disbursed,historicSql.reversed,historicSql.net,historicSql.reserved]);
  assert.equal(historicParity.remaining.toFixed(2),"83.01");
  assert.equal(historicParity.available.toFixed(2),"74.00");
  assert.deepEqual(await state(historical),beforeHistory);
  const wideSql=await totals(ids(9));
  const wideParity=calculateSettlementFinancials({
    advance:"9999999999.99",payments:[],retained:"0",refunds:[
      {id:"wide-one",amount:"9999999999.99",status:"REVERSED",initiatedAt:true,paidAt:true,confirmedByUserId:roleAdmin,
        reversals:[{id:"wide-reversal",amount:"9999999999.99"}]},
      {id:"wide-two",amount:"9999999999.99",status:"PAID",initiatedAt:true,paidAt:true,confirmedByUserId:roleAdmin,reversals:[]},
    ],
  });
  assert.equal(wideParity.disbursed.toFixed(2),wideSql.disbursed);
  assert.equal(wideParity.reversed.toFixed(2),wideSql.reversed);
  assert.equal(wideParity.net.toFixed(2),wideSql.net);
  assert.equal(wideParity.available.toFixed(2),"0.00");
  const scope=await fixture(20);
  const first=await transaction(db,c=>plan(c,scope,"99.99"));
  const second=await transaction(db,c=>plan(c,scope,"0.01",{method:"BANK_TRANSFER"}));
  const capacity={code:"23514",constraint:"Settlement_refund_capacity"};
  await rejected("one cent over exact capacity",scope,c=>plan(c,scope,"0.01"),capacity);
  await transaction(db,c=>withdraw(c,scope,second));
  await transaction(db,async c=>{
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("SET CONSTRAINTS ALL DEFERRED");
    await plan(c,scope,"0.01");
    await c.query('SET CONSTRAINTS "SaleRefund_financial_final" IMMEDIATE');
    await c.query("SAVEPOINT earlier_check");
    await assert.rejects(plan(c,scope,"0.01"),capacity);
    await c.query("ROLLBACK TO SAVEPOINT earlier_check");
  });
  await rejected("all immediate rejects plan without command",scope,async c=>{
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await withdraw(c,scope,first);
  },{code:"23514",message:"Withdrawal requires its committed command"});
  await rejected("named early constraint rejects orphan supersession",scope,async c=>{
    await terminate(c,first,"SUPERSEDED");
    await c.query('SET CONSTRAINTS "SaleRefund_financial_final" IMMEDIATE');
  },{code:"23514",message:"Superseded refund requires its replacement"});
  await rejected("named constraint re-deferred still checks later withdrawal",scope,async c=>{
    await c.query('SET CONSTRAINTS "SaleRefund_financial_final" IMMEDIATE');
    await c.query('SET CONSTRAINTS "SaleRefund_financial_final" DEFERRED');
    await terminate(c,first,"WITHDRAWN");
  },{code:"23514",message:"Withdrawal requires its committed command"});
  assert.equal((await totals(scope)).reserved,"100.00");
  for (const executionStatus of ["PAID","FAILED"]) {
    await rejected(`execution is blocked from PLANNED: ${executionStatus}`,scope,c=>c.query(
      'UPDATE "SaleRefund" SET status=$2,version=version+1 WHERE id=$1',[first,executionStatus]),"55000");
  }
  await rejected("no new historical reversal",historical,c=>c.query(`INSERT INTO "SaleRefundReversal"
    (id,"refundId",amount,reason,"idempotencyKey","reversedByUserId","approvedByUserId")
    VALUES ('guard-probe-reversal','legacy-paid',1,'Synthetic probe','guard-probe-reversal',$1,$1)`,[roleAdmin]),"55000");
  await rejected("legacy execution is immutable",historical,c=>c.query(
    'UPDATE "SaleRefund" SET amount=amount+1 WHERE id=\'legacy-paid\''),"55000");

  let predecessor=first;
  const chain=[first];
  for (const amount of ["90.00","90.00","99.99"]) {
    predecessor=await transaction(db,async c=>{
      await terminate(c,predecessor,"SUPERSEDED");
      return plan(c,scope,amount,{actor:roleAdmin,replaces:predecessor});
    });
    chain.push(predecessor);
  }
  await transaction(db,c=>withdraw(c,scope,predecessor));
  const history=await state(scope);
  assert.deepEqual(chain.map(id=>history.refunds.find(row=>row.id===id).replacesRefundId),[null,...chain.slice(0,-1)]);
  assert.deepEqual(chain.map(id=>history.refunds.find(row=>row.id===id).status),["SUPERSEDED","SUPERSEDED","SUPERSEDED","WITHDRAWN"]);
  assert.deepEqual(chain.map(id=>history.refunds.find(row=>row.id===id).recipient),Array(4).fill(recipient));
  assert.equal((await totals(scope)).reserved,"0.01");
  const records=(await db.query(`SELECT id,status,amount::text,"terminalAt","terminalByUserId","terminalReason"
    FROM "SaleRefund" WHERE "settlementId"=$1`,[scope.parent])).rows;
  const parity=calculateSettlementFinancials({advance:"100.00",payments:[],retained:"0.00",refunds:records.map(row=>({...row,reversals:[]}))});
  const sql=await totals(scope);
  assert.deepEqual([parity.disbursed,parity.reversed,parity.net,parity.reserved].map(amount=>amount.toFixed(2)),
    [sql.disbursed==="0"?"0.00":sql.disbursed,sql.reversed==="0"?"0.00":sql.reversed,sql.net==="0"?"0.00":sql.net,sql.reserved]);
  assert.equal(parity.remaining.toFixed(2),"100.00");
  assert.equal(parity.available.toFixed(2),"99.99");
  tsx.unregister();

  for (const assignment of [
    "amount=2", "method='BANK_TRANSFER'", "recipient='Different'", `"settlementId"='guard-parent-4'`,
    `"approvedRevisionId"='guard-revision-4'`, `"requestedByUserId"='guard-admin'`, `"plannedAt"=NOW()`,
    "purpose='Different'", `"idempotencyKey"='different'`, `"replacesRefundId"='${first}'`,
    "version=version+1", "status='PLANNED'", `"terminalReason"='Different'`,
    "status='INITIATED'", "status='PAID'", "status='FAILED'",
  ]) await rejected(`immutable terminal evidence: ${assignment}`,scope,
    c=>c.query(`UPDATE "SaleRefund" SET ${assignment} WHERE id=$1`,[predecessor]),"55000");
  const other=await fixture(21,{snapshot:true});
  const approvedAuth=await transaction(db,c=>authorizeRecipient(c,scope,{intent:"unicode-intent-v1"}));
  const consumed=await transaction(db,c=>plan(c,scope,"5.00",approvedAuth));
  await transaction(db,c=>withdraw(c,scope,consumed));
  await rejected("authorization reuse after withdrawal",scope,c=>plan(c,scope,"5.00",approvedAuth),
    {code:"23505",constraint:"SaleRefund_recipientAuthorizationId_key"});
  await rejected("cross-settlement authorization",other,c=>plan(c,other,"5.00",approvedAuth),
    {code:"23514",message:"Refund plan does not match recipient authorization"});
  for (const options of [{version:2},{digest:"0".repeat(64)},{actor:staff}]) {
    await rejected("invalid authorization",scope,c=>authorizeRecipient(c,scope,options),
      {code:"23514",message:"Invalid refund recipient authorization"});
  }
  for (const sqlText of ['UPDATE "SaleRefundRecipientAuthorization" SET recipient=\'Other\' WHERE id=$1',
    'DELETE FROM "SaleRefundRecipientAuthorization" WHERE id=$1']) {
    await rejected("immutable recipient authorization",scope,c=>c.query(sqlText,[approvedAuth.authorization]),"55000");
  }
  const anotherAuth=await transaction(db,c=>authorizeRecipient(c,scope));
  const authorizedPredecessor=await transaction(db,c=>plan(c,scope,"5.00",anotherAuth));
  await transaction(db,c=>replace(c,scope,authorizedPredecessor,"4.00"));
  await rejected("authorization reuse after replacement",scope,c=>plan(c,scope,"5.00",anotherAuth),
    {code:"23505",constraint:"SaleRefund_recipientAuthorizationId_key"});
  await rejected("wrong actor on a pending plan command",scope,async c=>{
    const id=await plan(c,scope,"1.00",{omitCommand:true});
    await command(c,scope,"CREATE_REFUND_PLAN",{key:id,result:id,resultRefundVersion:1,actor:roleAdmin});
  },{code:"23514",message:"Invalid refund result command evidence"});
  await rejected("missing plan command result",scope,async c=>{
    const id=await plan(c,scope,"1.00",{omitCommand:true});
    await command(c,scope,"CREATE_REFUND_PLAN",{key:id,resultRefundVersion:1,actor:staff});
  },{code:"23514",message:"Invalid refund result command evidence"});
  await rejected("invalid authorization command rolls back authorization",scope,c=>authorizeRecipient(c,scope,{commandVersion:1}),
    {code:"23514",message:"Invalid approved revision command version"});
  await rejected("authorization command cannot cross settlements",scope,async c=>{
    const {authorization}=await authorizeRecipient(c,scope,{omitCommand:true});
    await command(c,other,"AUTHORIZE_REFUND_RECIPIENT",{authorization});
  },{code:"23503",constraint:"SettlementCommand_recipient_auth_fkey"});
  await db.query('UPDATE "User" SET "isActive"=false WHERE id=$1',[roleAdmin]);
  try {
    await rejected("inactive administrator cannot authorize",scope,c=>authorizeRecipient(c,scope),
      {code:"23514",message:"Invalid refund recipient authorization"});
  } finally {
    await db.query('UPDATE "User" SET "isActive"=true WHERE id=$1',[roleAdmin]);
  }
  await rejected("unrelated scope on a new plan command",scope,async c=>{
    const id=await plan(c,scope,"1.00",{omitCommand:true});
    await command(c,other,"CREATE_REFUND_PLAN",{key:id,result:id,resultRefundVersion:1,actor:staff});
  },{code:"23503",constraint:"SettlementCommand_result_refund_fkey"});
  await rejected("invalid withdrawal version rolls back release",scope,async c=>{
    const id=await plan(c,scope,"1.00");
    await terminate(c,id,"WITHDRAWN");
    await command(c,scope,"WITHDRAW_REFUND_PLAN",{target:id,expectedRefundVersion:5,resultRefundVersion:6});
  },{code:"23514",message:"Invalid refund target command evidence"});
  for (const statement of ['UPDATE "SaleSettlementCommand" SET "payloadDigest"=repeat(\'b\',64) WHERE id=$1',
    'DELETE FROM "SaleSettlementCommand" WHERE id=$1']) {
    await rejected("immutable replacement command",scope,c=>c.query(statement,[chain[1]]),"55000");
  }
  await rejected("wrong snapshot name",other,c=>plan(c,other,"1",{recipient,basis:"SALE_CUSTOMER_SNAPSHOT"}));
  await rejected("cannot prefer customer fallback over snapshot",other,c=>plan(c,other,"1"));
  await db.query('UPDATE "Customer" SET "fullName"=\'Updated synthetic name\' WHERE id=\'guard-customer\'');
  assert.deepEqual((await state(scope)).refunds.filter(row=>chain.includes(row.id)),history.refunds.filter(row=>chain.includes(row.id)));
  await db.query('UPDATE "Customer" SET "fullName"=$1 WHERE id=\'guard-customer\'',[recipient]);

  const generations=await fixture(22);
  let current=generations, previous;
  const oldPlans=[];
  const oldAuthorization=await transaction(db,c=>authorizeRecipient(c,generations));
  for (const [number,retained] of [[2,"10.00"],[3,"20.00"]]) {
    const legacyPlan=await transaction(db,c=>plan(c,current,"5.00",number===2?oldAuthorization:{revisionVersion:3}));
    oldPlans.push(legacyPlan);
    const next=await transaction(db,c=>open(c,current,number,number===2?2:3));
    await transaction(db,c=>proposeAmendment(c,current,next,retained));
    await transaction(db,async c=>{
      await terminate(c,legacyPlan,"SUPERSEDED",next);
      await approveAmendment(c,current,next);
    });
    if (previous) {
      const snapshot=await state(generations);
      assert.deepEqual(snapshot.revisions.find(r=>r.id===previous.id),previous);
      assert.equal(snapshot.refunds.find(r=>r.id===oldPlans[0]).supersededByRevisionId,previous.id);
    }
    previous=(await state(generations)).revisions.find(r=>r.id===next);
    current={...current,revision:next};
  }
  await rejected("authorization cannot follow a superseded revision",generations,
    c=>plan(c,current,"5.00",{...oldAuthorization,revisionVersion:3}),
    {code:"23514",message:"Refund plan does not match recipient authorization"});
  await transaction(db,c=>plan(c,current,"80.00",{revisionVersion:3}));
  assert.equal((await totals(generations)).reserved,"80.00");
  assert.equal((await state(generations)).parent.currentApprovedRevisionId,current.revision);
  await rejected("old revision may not reserve after multiple amendments",generations,c=>plan(c,generations,"0.01"));
  const reservedAfterAmendment=(await state(generations)).refunds.find(row=>row.status==="PLANNED").id;
  const fullRetention=await transaction(db,c=>open(c,current,4,3));
  await transaction(db,c=>proposeAmendment(c,current,fullRetention,"100.00"));
  await rejected("amendment supersession must become current",generations,c=>terminate(c,reservedAfterAmendment,"SUPERSEDED",fullRetention),
    {code:"23514",message:"Refund supersession requires committed amendment approval"});
  await transaction(db,async c=>{
    await terminate(c,reservedAfterAmendment,"SUPERSEDED",fullRetention);
    await approveAmendment(c,current,fullRetention);
  });
  assert.equal((await totals(generations)).reserved,"0");
  await rejected("zero obligation rejects one cent",generations,c=>plan(c,{...current,revision:fullRetention},"0.01",{revisionVersion:3}),capacity);
  await epochBoundary(await fixture(23));
  const release=await fixture(24);
  const released=await transaction(db,c=>plan(c,release,"100.00"));
  await orderedRace(c=>withdraw(c,release,released),c=>plan(c,release,"100.00"),null);
  assert.equal((await totals(release)).reserved,"100.00");
  const releaseAgain=(await state(release)).refunds.find(row=>row.status==="PLANNED").id;
  await orderedRace(c=>withdraw(c,release,releaseAgain),c=>plan(c,release,"100.00"),"40001","REPEATABLE READ");
  assert.equal((await totals(release)).reserved,"0");
  const opening=await fixture(25);
  await orderedRace(c=>open(c,opening,2),c=>plan(c,opening,"1.00"),"23514");
  assert.equal((await state(opening)).revisions.filter(row=>row.status==="DRAFT").length,1);
  assert.equal((await totals(opening)).reserved,"0");
  const competing=await fixture(26);
  await orderedRace(c=>open(c,competing,2),c=>open(c,competing,3),"23505");
  assert.equal((await state(competing)).revisions.filter(row=>row.status==="DRAFT").length,1);
  const reuse=await fixture(27);
  const consumedByRace=await transaction(db,c=>authorizeRecipient(c,reuse));
  await orderedRace(c=>plan(c,reuse,"5.00",consumedByRace),c=>plan(c,reuse,"5.00",consumedByRace),"23505");
  assert.equal((await totals(reuse)).reserved,"5.00");
  const keyA=await fixture(28),keyB=await fixture(29),shared=key();
  await orderedRace(c=>authorizeRecipient(c,keyA,{commandKey:shared}),c=>authorizeRecipient(c,keyB,{commandKey:shared}),"23505");
  assert.equal((await state(keyA)).commands.length,1);
  assert.equal((await state(keyB)).commands.length,0);
  assert.equal((await totals(keyA)).reserved,"0");
  assert.equal((await totals(keyB)).reserved,"0");
  assert.equal((await state(keyB)).authorizations.length,0);

  const replacementRace=await fixture(30);
  const replacementTarget=await transaction(db,c=>plan(c,replacementRace,"80.00"));
  await rejected("replacement without command after successor creation",replacementRace,async c=>{
    await terminate(c,replacementTarget,"SUPERSEDED");
    await plan(c,replacementRace,"60.00",{actor:roleAdmin,replaces:replacementTarget,omitCommand:true});
  },{code:"23514",message:"Superseded refund requires its replacement"});
  await orderedRace(c=>replace(c,replacementRace,replacementTarget,"60.00"),c=>plan(c,replacementRace,"40.00"),null);
  assert.equal((await totals(replacementRace)).reserved,"100.00");
  const competingReplacement=(await state(replacementRace)).refunds.find(row=>row.replacesRefundId===replacementTarget).id;
  await orderedRace(c=>replace(c,replacementRace,competingReplacement,"50.00"),
    c=>replace(c,replacementRace,competingReplacement,"40.00"),"55000");
  assert.equal((await totals(replacementRace)).reserved,"90.00");
  const withdrawalRace=await fixture(31);
  const withdrawalTarget=await transaction(db,c=>plan(c,withdrawalRace,"40.00"));
  await orderedRace(c=>withdraw(c,withdrawalRace,withdrawalTarget),
    c=>replace(c,withdrawalRace,withdrawalTarget,"40.00"),"55000");
  assert.equal((await totals(withdrawalRace)).reserved,"0");

  for (const [index,operation] of [[32,"authorize"],[33,"withdraw"],[34,"replace"]]) {
    const target=await fixture(index);
    const previousPlan=await transaction(db,c=>plan(c,target,"10.00"));
    await orderedRace(c=>open(c,target,2),c=>operation==="authorize"?authorizeRecipient(c,target):
      operation==="withdraw"?withdraw(c,target,previousPlan):replace(c,target,previousPlan,"20.00"),"23514");
    const snapshot=await state(target);
    assert.equal(snapshot.refunds[0].status,"PLANNED");
    assert.equal(snapshot.authorizations.length,0);
    assert.equal((await totals(target)).reserved,"10.00");
  }
  const approvalRace=await fixture(35);
  const approvalDraft=await transaction(db,c=>open(c,approvalRace,2));
  await orderedRace(c=>proposeAmendment(c,approvalRace,approvalDraft,"10.00"),
    c=>approveAmendment(c,approvalRace,approvalDraft),null);
  assert.equal((await state(approvalRace)).parent.currentApprovedRevisionId,approvalDraft);
  const oldApproval=await fixture(36);
  const oldDraft=await transaction(db,c=>open(c,oldApproval,2));
  await transaction(db,c=>proposeAmendment(c,oldApproval,oldDraft,"10.00"));
  await orderedRace(c=>approveAmendment(c,oldApproval,oldDraft),c=>plan(c,oldApproval,"10.00"),"23514");
  assert.equal((await state(oldApproval)).parent.currentApprovedRevisionId,oldDraft);
  assert.equal((await totals(oldApproval)).reserved,"0");
  const discardRace=await fixture(37);
  const discardDraft=await transaction(db,c=>open(c,discardRace,2));
  await orderedRace(c=>discard(c,discardRace,discardDraft),c=>plan(c,discardRace,"10.00"),null);
  assert.equal((await state(discardRace)).parent.currentApprovedRevisionId,discardRace.revision);
  assert.equal((await totals(discardRace)).reserved,"10.00");
  const competingDiscard=await fixture(38);
  const competingDraft=await transaction(db,c=>open(c,competingDiscard,2));
  await rejected("discard without command rolls back draft change",competingDiscard,c=>c.query(
    `UPDATE "SaleSettlementRevision" SET status='DISCARDED',version=2,"discardedById"=$2,"discardedAt"=NOW(),"discardReason"='Synthetic' WHERE id=$1`,
    [competingDraft,roleAdmin]),{code:"23514",message:"Amendment change requires its committed command"});
  await transaction(db,c=>proposeAmendment(c,competingDiscard,competingDraft,"10.00"));
  await orderedRace(c=>approveAmendment(c,competingDiscard,competingDraft),
    c=>discard(c,competingDiscard,competingDraft),"55000");
  assert.equal((await state(competingDiscard)).parent.currentApprovedRevisionId,competingDraft);
  const three=await fixture(39);
  const contenders=Array.from({length:3},()=>new Client({connectionString:process.env.TEST_DATABASE_URL,query_timeout:15_000}));
  try {
    for (const c of contenders) await c.connect();
    const outcomes=await Promise.all(contenders.map(c=>transaction(c,tx=>plan(tx,three,"40.00"))
      .then(()=>null,error=>error.code)));
    assert.equal(outcomes.filter(code=>code===null).length,2);
    assert.equal(outcomes.filter(code=>code==="23514").length,1);
    assert.equal((await totals(three)).reserved,"80.00");
    assert.equal((await state(three)).commands.length,2);
    concurrencyCases++;
  } finally {
    for (const c of contenders) await c.end();
  }
  await directSqlDeadlock(await fixture(40));
  const cent=await fixture(41);
  await orderedRace(c=>plan(c,cent,"99.99"),c=>plan(c,cent,"0.02"),"23514");
  assert.equal((await totals(cent)).reserved,"99.99");
  console.log("PASS restricted role, epoch rollback, ordered concurrency, and direct SQL deadlock rollback");
  console.log("PASS adversarial exact capacity, early constraints, replacement and amendment generations, recipient integrity and SQL/Decimal parity");
}

try {
  assert.equal((await db.query(`SELECT to_regclass('public."_prisma_migrations"') AS history`)).rows[0].history,null);
  await historicalSchema(16);
  assert.equal(await applied(),16);
  await db.query(`INSERT INTO "User" (id,username,"passwordHash",role,"updatedAt") VALUES
    ('guard-admin','Synthetic guard admin','disabled-fixture','ADMIN',NOW()),
    ('guard-staff','Synthetic guard staff','disabled-fixture','STAFF',NOW());
    INSERT INTO "Customer" (id,"fullName",nic,mobile,address,"updatedAt")
      VALUES ('guard-customer','Synthetic refund customer','299999999999','0779999999','Synthetic',NOW())`);
  const historicalExecution = await fixture(1);
  const ambiguous = await fixture(2);
  const historicalScopes=[historicalExecution,ambiguous];
  await db.query(`INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId",
    "confirmedByUserId","initiatedAt","paidAt","failedAt","failureReason","updatedAt") VALUES
    ('legacy-paid',$1,10,'CASH','Synthetic','PAID','legacy-paid',$3,$3,NOW(),NOW(),NULL,NULL,NOW()),
    ('legacy-failed',$2,10,'CASH','Synthetic','FAILED','legacy-failed',$3,NULL,NULL,NULL,NOW(),'Synthetic',NOW())`,
  [historicalExecution.parent,ambiguous.parent,roleAdmin]);
  if (runAdversarial) await transaction(db,async c=>{
    await c.query(`INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,reference,status,"idempotencyKey","requestedByUserId",
      "confirmedByUserId","initiatedAt","paidAt","updatedAt") VALUES
      ('historic-partial',$1,10.99,'CASH','Synthetic',NULL,'PAID','historic-partial',$2,$2,NOW(),NOW(),NOW()),
      ('historic-full',$1,20,'CASH','Synthetic',NULL,'PAID','historic-full',$2,$2,NOW(),NOW(),NOW()),
      ('historic-reserve',$1,5.01,'CARD','Synthetic','Fixture receipt','PLANNED','historic-reserve',$2,NULL,NULL,NULL,NOW()),
      ('historic-initiated',$1,4,'BANK_TRANSFER','Synthetic','Fixture receipt','INITIATED','historic-initiated',$2,NULL,NOW(),NULL,NOW())`,
    [historicalExecution.parent,roleAdmin]);
    await c.query(`INSERT INTO "SaleRefundReversal" (id,"refundId",amount,reason,"idempotencyKey","reversedByUserId","approvedByUserId") VALUES
      ('historic-partial-reversal','historic-partial',4,'Synthetic','historic-partial-reversal',$1,$1),
      ('historic-full-reversal','historic-full',20,'Synthetic','historic-full-reversal',$1,$1)`,[roleAdmin]);
    await c.query(`UPDATE "SaleRefund" SET status='PARTIALLY_REVERSED' WHERE id='historic-partial';
      UPDATE "SaleRefund" SET status='REVERSED' WHERE id='historic-full'`);
  });
  if (runAdversarial) {
    const wide=await fixture(9,{gross:"9999999999.99"});
    historicalScopes.push(wide);
    for (const id of ["wide-one","wide-two"]) {
      await db.query(`INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey",
        "requestedByUserId","confirmedByUserId","initiatedAt","paidAt","updatedAt")
        VALUES ($1::text,$2,9999999999.99,'CASH','Synthetic','PAID',$1::text,$3,$3,NOW(),NOW(),NOW())`,[id,wide.parent,roleAdmin]);
      if (id==="wide-one") {
        await db.query(`INSERT INTO "SaleRefundReversal"
          (id,"refundId",amount,reason,"idempotencyKey","reversedByUserId","approvedByUserId")
          VALUES ('wide-reversal',$1,9999999999.99,'Synthetic','wide-reversal',$2,$2)`,[id,roleAdmin]);
        await db.query("UPDATE \"SaleRefund\" SET status='REVERSED' WHERE id=$1",[id]);
      }
    }
    await db.query(`INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,status,"idempotencyKey","requestedByUserId",
      "confirmedByUserId","initiatedAt","paidAt","updatedAt") VALUES
      ('historic-excess',$1,101,'CASH','Synthetic','PLANNED','historic-excess',$2,NULL,NULL,NULL,NOW()),
      ('historic-contradiction',$1,10,'CASH','Synthetic','PARTIALLY_REVERSED','historic-contradiction',$2,$2,NOW(),NOW()-interval '1 day',NOW())`,
    [ambiguous.parent,roleAdmin]);
    await assert.rejects(db.query(`INSERT INTO "SaleRefund" (id,"settlementId",amount,method,recipient,
      "idempotencyKey","requestedByUserId","updatedAt") VALUES ('missing-ref',$1,1,'BANK_TRANSFER','Synthetic','missing-ref',$2,NOW())`,
    [ambiguous.parent,roleAdmin]),{code:"23514",constraint:"SaleRefund_reference_check"});
  }
  const preflight = await readRefundPreflight(db);
  assert.equal(preflight.unversioned,runAdversarial?"10":"2");
  assert.equal(preflight.ambiguous_failures,"1");
  assert.equal(preflight.unsupported_versioned_parents,runAdversarial?"3":"2");
  if (runAdversarial) {
    assert.equal(preflight.contradictory_execution,"1");
    assert.equal(preflight.reversal_mismatches,"1");
    assert.equal(preflight.over_reserved_parents,"1");
    assert.equal(preflight.missing_references,"0");
  }
  const allHistoricalStates=async()=>{
    const snapshots=[];
    for (const scope of historicalScopes) snapshots.push(await state(scope));
    return snapshots;
  };
  const legacyBefore = await allHistoricalStates();
  await historicalSchema(18);
  assert.equal(await applied(),18);
  assert.deepEqual((await allHistoricalStates()).map(s=>({
    ...s,refunds:s.refunds.map(({authorizedPlanIntentId,...record})=>{
      assert.equal(authorizedPlanIntentId,null);
      return record;
    }),
  })),legacyBefore);
  assert.deepEqual(await readRefundPreflight(db),preflight);
  console.log("PASS preflight and 16-to-18 historical preservation");

  const executionBaseline = await allHistoricalStates();
  await historicalSchema(20);
  assert.equal(await applied(), 20);
  const upgraded = await allHistoricalStates();
  assert.deepEqual(upgraded.map(s => ({
    ...s, reversals: s.reversals.map(({ movementAttemptId, ...record }) => {
      assert.equal(movementAttemptId, null);
      return record;
    }),
  })), executionBaseline);
  assert.deepEqual(await readRefundPreflight(db), preflight);
  for (const relation of [
    "RefundMovementAttempt", "RefundDestinationVerification", "RefundOriginAccount",
    "RefundReferenceNamespace", "RefundMovementReference", "RefundReturnException",
    "RefundMovementIncident", "RefundRecoveryClearance",
  ]) {
    const { rows: [entry] } = await db.query(
      `SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = to_regclass($1)
        AND tgname IN ('RefundExecution_dormant', 'RefundExecution_no_truncate') AND tgenabled = 'O'`,
      [`public."${relation}"`],
    );
    assert.equal(entry.n, 2, `Dormant execution protection for ${relation}`);
  }
  const { rows: [indexes] } = await db.query(`SELECT count(*)::int AS n
    FROM pg_index index_definition JOIN pg_class index_name ON index_name.oid = index_definition.indexrelid
    WHERE index_name.relname IN ('RefundMovementAttempt_one_live_per_direction',
      'RefundMovementAttempt_one_confirmed_disbursement', 'RefundReferenceNamespace_bank_account_scope')
      AND index_definition.indisunique AND index_definition.indpred IS NOT NULL`);
  assert.equal(indexes.n, 3);
  const { rows: [holds] } = await db.query("SELECT settlement_guard.uncleared_recovery($1)::text AS amount", [historicalExecution.parent]);
  assert.equal(holds.amount, "0", "Historical recoveries must never create a synthetic clearance hold");
  await assert.rejects(db.query(`INSERT INTO "RefundOriginAccount"
    (id,"channelKey","protectedAccountKey","maskedLabel",active)
    VALUES ('synthetic-origin','test-channel','test-account','test masked',true)`), { code: "55000" });
  await assert.rejects(db.query('TRUNCATE "RefundRecoveryClearance"'), { code: "55000" });
  await assert.rejects(db.query(`INSERT INTO "SaleSettlementCommand"
    (id,operation,"actorId","revisionId","resultVersion","idempotencyKey","payloadDigest")
    VALUES ('dormant-test','CONFIRM_REFUND_DISBURSEMENT',$1,'missing',1,'dormant-test',$2)`,
    [roleAdmin, "a".repeat(64)]), { code: "55000" });
  console.log("PASS 18-to-20 historical preservation and dormant execution write rejection");
  const cashBaseline = await allHistoricalStates();
  await historicalSchema(21);
  assert.equal(await applied(), 21);
  assert.deepEqual(await allHistoricalStates(), cashBaseline);
  console.log("PASS 20-to-21 historical preservation");
  const exceptionBaseline = await allHistoricalStates();
  await historicalSchema(22);
  assert.equal(await applied(), 22);
  assert.deepEqual(await allHistoricalStates(), exceptionBaseline);
  console.log("PASS 21-to-22 historical preservation");
  const channelBaseline = await allHistoricalStates();
  await historicalSchema(23);
  assert.equal(await applied(), 23);
  assert.deepEqual(await allHistoricalStates(), channelBaseline);
  console.log("PASS 22-to-23 historical preservation");
  const incidentBaseline = await allHistoricalStates();
  await historicalSchema(24);
  assert.equal(await applied(), 24);
  assert.deepEqual(await allHistoricalStates(), incidentBaseline);
  console.log("PASS 23-to-24 historical preservation");
  const recoveryBaseline = await allHistoricalStates();
  await historicalSchema(25);
  assert.equal(await applied(), 25);
  assert.deepEqual(await allHistoricalStates(), recoveryBaseline);
  console.log("PASS 24-to-25 historical preservation");
  const amendmentBaseline = await allHistoricalStates();
  await historicalSchema(26);
  assert.equal(await applied(), 26);
  assert.deepEqual(await allHistoricalStates(), amendmentBaseline);
  console.log("PASS 25-to-26 historical preservation");
  const completionBaseline = await allHistoricalStates();
  deploy("prisma7.config.ts");
  assert.equal(await applied(), names.length);
  assert.deepEqual(await allHistoricalStates(), completionBaseline);
  console.log(`PASS 26-to-${names.length} historical preservation`);

  await rejected("historical execution blocks amendment",historicalExecution,c=>open(c,historicalExecution,2));
  await rejected("ambiguous failure blocks amendment",ambiguous,c=>open(c,ambiguous,2));
  await rejected("legacy evidence blocks planning",ambiguous,c=>plan(c,ambiguous,"1.00"));
  const scope = await fixture(3,{snapshot:true});
  const other = await fixture(4);
  const original = {recipient:"Sale-time customer",basis:"SALE_CUSTOMER_SNAPSHOT"};
  const cash = await transaction(db,c=>plan(c,scope,"25.00",original));
  const transfer = await transaction(db,c=>plan(c,scope,"25.00",{...original,method:"BANK_TRANSFER"}));
  assert.equal((await state(scope)).refunds.find(r=>r.id===transfer).reference,null);
  await rejected("individual over-reservation",scope,c=>plan(c,scope,"101.00",original));
  await rejected("aggregate over-reservation",scope,c=>plan(c,scope,"51.00",original));
  await rejected("other settlement revision",scope,c=>plan(c,scope,"1.00",{...original,revision:other.revision}));
  await rejected("invalid initial version",scope,c=>plan(c,scope,"1.00",{...original,version:2}));
  await rejected("wrong customer provenance",scope,c=>plan(c,scope,"1.00"));
  await rejected("direct epoch reset",scope,c=>c.query('UPDATE "SaleCancellationSettlement" SET "reservationEpoch"=0 WHERE id=$1',[scope.parent]),"55000");
  await rejected("direct internal ticket write",scope,c=>c.query(`INSERT INTO settlement_guard.epoch_ticket VALUES
    (pg_current_xact_id(),pg_backend_pid(),$1,0)`,[scope.parent]),"55000");
  await rejected("immutable amount",scope,c=>c.query('UPDATE "SaleRefund" SET amount=1 WHERE id=$1',[cash]),"55000");
  await rejected("refund deletion",scope,c=>c.query('DELETE FROM "SaleRefund" WHERE id=$1',[cash]),"55000");
  await rejected("versioned execution",scope,c=>c.query(`UPDATE "SaleRefund" SET status='INITIATED',"initiatedAt"=NOW() WHERE id=$1`,[cash]),"55000");
  await rejected("unversioned bypass",scope,c=>c.query(`INSERT INTO "SaleRefund"
    (id,"settlementId",amount,method,recipient,"idempotencyKey","requestedByUserId","updatedAt")
    VALUES ('legacy-bypass',$1,1,'CASH','Synthetic','bypass',$2,NOW())`,[scope.parent,staff]),"55000");
  await rejected("deferred missing command",scope,c=>plan(c,scope,"1.00",{...original,omitCommand:true}));
  await rejected("invalid command rollback",scope,async c=>{
    const result = await plan(c,scope,"1.00",{...original,omitCommand:true});
    await command(c,scope,"CREATE_REFUND_PLAN",{key:result,result,resultRefundVersion:1,actor:staff,resultVersion:9});
  });
  await rejected("orphan supersession",scope,c=>terminate(c,cash,"SUPERSEDED"));
  await rejected("replacement capacity rollback",scope,async c=>{
    await terminate(c,cash,"SUPERSEDED");
    await plan(c,scope,"76.00",{...original,replaces:cash,actor:roleAdmin});
  });

  const intent = key(), authorization = key(), alternative = "Authorized synthetic recipient";
  await transaction(db,async c=>{
    await c.query(`INSERT INTO "SaleRefundRecipientAuthorization"
      (id,"settlementId","approvedRevisionId","planIntentId","intentVersion","intentDigest",recipient,amount,method,reason,"authorizedByUserId")
      VALUES ($1,$2,$3,$4,1,$5,$6,5,'CASH','Synthetic authorization',$7)`,
    [authorization,scope.parent,scope.revision,intent,digest([1,scope.parent,scope.revision,"5.00","CASH",alternative,intent]),alternative,roleAdmin]);
    await command(c,scope,"AUTHORIZE_REFUND_RECIPIENT",{authorization});
  });
  const alternativePlan={recipient:alternative,basis:"AUTHORIZED_ALTERNATIVE",authorization,intent};
  await rejected("recipient mismatch",scope,c=>plan(c,scope,"5.00",{...alternativePlan,recipient:"Different"}));
  await rejected("amount mismatch",scope,c=>plan(c,scope,"6.00",alternativePlan));
  await rejected("method mismatch",scope,c=>plan(c,scope,"5.00",{...alternativePlan,method:"BANK_TRANSFER"}));
  await rejected("intent mismatch",scope,c=>plan(c,scope,"5.00",{...alternativePlan,intent:"other"}));
  await transaction(db,c=>plan(c,scope,"5.00",alternativePlan));
  await rejected("authorization replay",scope,c=>plan(c,scope,"5.00",alternativePlan),"23505");
  await transaction(db,async c=>{
    await terminate(c,cash,"WITHDRAWN");
    await command(c,scope,"WITHDRAW_REFUND_PLAN",{target:cash,expectedRefundVersion:1,resultRefundVersion:2});
  });
  await rejected("cross revision replacement",scope,async c=>{
    await terminate(c,transfer,"SUPERSEDED");
    await plan(c,other,"1.00",{replaces:transfer,actor:roleAdmin});
  },"23503");
  const replacement = await transaction(db,async c=>{
    await terminate(c,transfer,"SUPERSEDED");
    return plan(c,scope,"30.00",{...original,replaces:transfer,actor:roleAdmin});
  });
  await rejected("duplicate replacement",scope,c=>plan(c,scope,"1.00",{...original,replaces:transfer,actor:roleAdmin}),"23505");
  const self = key();
  await rejected("self replacement",scope,c=>plan(c,scope,"1.00",{...original,id:self,replaces:self,actor:roleAdmin}));

  const draft = await transaction(db,c=>open(c,scope,2));
  await rejected("planning during amendment",scope,c=>plan(c,scope,"1.00",original));
  await rejected("withdrawal during amendment",scope,c=>terminate(c,replacement,"WITHDRAWN"));
  await rejected("replacement during amendment",scope,c=>plan(c,scope,"1.00",{...original,replaces:transfer,actor:roleAdmin}));
  const beforeDiscard=await state(scope);
  await transaction(db,async c=>{
    await c.query(`UPDATE "SaleSettlementRevision" SET status='DISCARDED',version=2,"discardedById"=$2,
      "discardedAt"=NOW(),"discardReason"='Synthetic discard' WHERE id=$1`,[draft,roleAdmin]);
    await command(c,scope,"DISCARD_AMENDMENT",{revision:draft,predecessor:scope.revision,expectedVersion:1,resultVersion:2});
  });
  const discarded=await state(scope);
  assert.deepEqual(discarded.refunds,beforeDiscard.refunds);
  assert.equal(discarded.parent.currentApprovedRevisionId,scope.revision);
  const nextDraft=await transaction(db,c=>open(c,scope,3));
  await transaction(db,c=>proposeAmendment(c,scope,nextDraft,"90.00"));
  await rejected("approval leaves old reservations",scope,c=>approveAmendment(c,scope,nextDraft));
  const oldPlans=(await state(scope)).refunds.filter(r=>r.status==="PLANNED");
  await rejected("approval rolls back supersession",scope,async c=>{
    for (const r of oldPlans) await terminate(c,r.id,"SUPERSEDED",nextDraft);
    await approveAmendment(c,scope,nextDraft,true);
  });
  await transaction(db,async c=>{
    for (const r of oldPlans) await terminate(c,r.id,"SUPERSEDED",nextDraft);
    await approveAmendment(c,scope,nextDraft);
  });
  const approved=await state(scope);
  assert.equal(approved.parent.currentApprovedRevisionId,nextDraft);
  assert.equal(approved.parent.approvedRetainedAmount,90);
  assert.ok(oldPlans.every(old=>approved.refunds.some(r=>r.id===old.id&&r.status==="SUPERSEDED"&&r.approvedRevisionId===scope.revision)));
  console.log("PASS focused plan, authorization, withdrawal, replacement, amendment, rejection and rollback cases");

  for (const [n,isolation,first,second,code] of [
    [5,"READ COMMITTED","60.00","60.00","23514"],
    [6,"SERIALIZABLE","60.00","60.00","40001"],
    [7,"REPEATABLE READ","60.00","60.00","40001"],
    [8,"READ COMMITTED","30.00","40.00",null],
  ]) {
    const target=await fixture(n);
    const a=new Client({connectionString:process.env.TEST_DATABASE_URL,query_timeout:15_000});
    const b=new Client({connectionString:process.env.TEST_DATABASE_URL,query_timeout:15_000});
    try {
      await a.connect(); await b.connect();
      await a.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      await b.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      await b.query('SELECT "reservationEpoch" FROM "SaleCancellationSettlement" WHERE id=$1',[target.parent]);
      await plan(a,target,first);
      const contender=plan(b,target,second).then(()=>b.query("COMMIT")).then(()=>null,error=>error);
      const deadline=Date.now()+5_000;
      let waiting=false;
      while (Date.now()<deadline) {
        const {rows:[lock]}=await db.query("SELECT $1::int=ANY(pg_blocking_pids($2)) AS waiting",[a.processID,b.processID]);
        if (lock.waiting) { waiting=true; break; }
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.equal(waiting,true,"Reservation contender must wait on the first transaction");
      await a.query("COMMIT");
      const error=await contender;
      assert.equal(error?.code??null,code);
      if (error) await b.query("ROLLBACK");
      const {rows:[totals]}=await db.query(`SELECT count(*)::int AS n, sum(amount)::text AS amount
        FROM "SaleRefund" WHERE "settlementId"=$1`,[target.parent]);
      assert.deepEqual(totals,code?{n:1,amount:"60.00"}:{n:2,amount:"70.00"});
      assert.equal((await state(target)).parent.reservationEpoch,code?1:2);
      concurrencyCases++;
      console.log(`PASS ${isolation} competing reservation: ${code??"both committed"}`);
    } finally {
      await a.end(); await b.end();
    }
  }
  if (runAdversarial) await adversarial();
  console.log(`PASS ${rejectedCases} verified rejection/rollback cases and ${concurrencyCases} multi-connection cases`);
} finally {
  await db.end();
}
