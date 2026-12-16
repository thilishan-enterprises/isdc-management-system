/** Database-free, exact-cents SALES source/adjustment aggregation. */

export type CommissionSourceInput = { id: string; employeeId: string; businessDate: string; amount: string | null };
export type CommissionAdjustmentInput = { id: string; employeeId: string; businessDate: string; sourceType: string; sourceId: string; revision: number; priorAmount: string | null; amount: string; difference: string };
export type CommissionAnomaly = { code: string; adjustmentId?: string; revision?: string | number; detail: string };
export type CommissionFactResult = { sourceId: string; sourceEmployeeId: string; sourceBusinessDate: string; sourceAmountCents: string | null; adjustmentDifferenceCents: string; canonicalEffectiveCents: string | null; helperUnresolvedCount: number; employeeDateTotalsCents: Record<string, Record<string, string>>; anomalies: CommissionAnomaly[] };

const zero = () => BigInt(0);
const cents = (value: string): bigint => {
  if (typeof value !== "string") throw new TypeError("Commission amount must be a decimal string.");
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new TypeError(`Invalid Decimal(24,2) amount: ${value}`);
  if (match[2].length > 22 || (match[2].length === 22 && BigInt(match[2]) > BigInt("9999999999999999999999"))) throw new RangeError("Commission amount exceeds Decimal(24,2) precision.");
  const fraction = (match[3] ?? "").padEnd(2, "0"), amount = BigInt(match[2]) * BigInt(100) + BigInt(fraction || "0");
  return match[1] === "-" && amount !== zero() ? -amount : amount;
};
const formatCents = (amount: bigint) => { const hundred = BigInt(100), abs = amount < zero() ? -amount : amount; return `${amount < zero() ? "-" : ""}${abs / hundred}.${String(abs % hundred).padStart(2, "0")}`; };
const validDate = (value: string) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const validId = (value: string) => typeof value === "string" && value.length > 0 && !/[\u0000-\u001f\u007f]/.test(value);
const stableSort = (a: CommissionAdjustmentInput, b: CommissionAdjustmentInput) => (Number.isSafeInteger(a.revision) ? a.revision : Number.MAX_SAFE_INTEGER) - (Number.isSafeInteger(b.revision) ? b.revision : Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id);
function validateSource(row: CommissionSourceInput) { if (!validId(row.id) || !validId(row.employeeId) || !validDate(row.businessDate)) throw new TypeError("Invalid commission source identity, employee, or business date."); if (row.amount !== null) cents(row.amount); }
function validateAdjustment(row: CommissionAdjustmentInput) { if (!validId(row.id) || !validId(row.employeeId) || !validId(row.sourceId) || !validDate(row.businessDate) || typeof row.sourceType !== "string") throw new TypeError("Invalid commission adjustment identity, employee, or business date."); if (row.priorAmount !== null) cents(row.priorAmount); cents(row.amount); cents(row.difference); }

/** Only SALES adjustments affect SALES totals. Every event keeps its recorded employee/date, matching commissionBalances() grouping. Transfer lineage is not inferred. */
export function calculateSalesCommission(sources: readonly CommissionSourceInput[], adjustments: readonly CommissionAdjustmentInput[]): CommissionFactResult[] {
  sources.forEach(validateSource); adjustments.forEach(validateAdjustment);
  const bySource = new Map<string, CommissionSourceInput>();
  for (const source of sources) { if (bySource.has(source.id)) throw new Error(`Duplicate commission source identity: ${source.id}`); bySource.set(source.id, source); }
  const sales = adjustments.filter(row => row.sourceType === "SALES"), grouped = new Map<string, CommissionAdjustmentInput[]>();
  for (const row of sales) grouped.set(row.sourceId, [...(grouped.get(row.sourceId) ?? []), row]);
  const results: CommissionFactResult[] = [];
  for (const source of sources) {
    const all = grouped.get(source.id) ?? [], ordered = [...all].sort(stableSort), anomalies: CommissionAnomaly[] = [];
    const valid = ordered.filter(row => Number.isSafeInteger(row.revision) && row.revision > 0);
    for (const row of ordered) if (!Number.isSafeInteger(row.revision) || row.revision < 1) anomalies.push({ code: "INVALID_REVISION", adjustmentId: row.id, revision: String(row.revision), detail: "Revision must be a positive safe integer." });
    const map = new Map<number, CommissionAdjustmentInput[]>();
    for (const row of valid) map.set(row.revision, [...(map.get(row.revision) ?? []), row]);
    for (const [revision, rows] of [...map].sort(([a], [b]) => a - b)) if (rows.length > 1) anomalies.push({ code: "DUPLICATE_REVISION", revision, detail: `Revision ${revision} has ${rows.length} rows; duplicate rows are excluded from chain comparisons.` });
    const chain = [...map.entries()].filter(([, rows]) => rows.length === 1).sort(([a], [b]) => a - b).map(([, rows]) => rows[0]);
    if (chain.length && chain[0].revision !== 1) anomalies.push({ code: "MISSING_INITIAL_REVISIONS", adjustmentId: chain[0].id, revision: chain[0].revision, detail: "Available revisions do not begin at revision 1." });
    for (let i = 1; i < chain.length; i++) if (chain[i].revision !== chain[i - 1].revision + 1) anomalies.push({ code: "REVISION_SEQUENCE_GAP", adjustmentId: chain[i].id, revision: chain[i].revision, detail: `Revision ${chain[i].revision} does not follow ${chain[i - 1].revision}.` });
    for (const row of ordered) { if (row.priorAmount === null) anomalies.push({ code: "UNVERIFIABLE_CHAIN", adjustmentId: row.id, revision: String(row.revision), detail: "Null priorAmount prevents chain verification." }); else if (cents(row.amount) - cents(row.priorAmount) !== cents(row.difference)) anomalies.push({ code: "ARITHMETIC_MISMATCH", adjustmentId: row.id, revision: String(row.revision), detail: "difference does not equal amount minus priorAmount." }); }
    if (ordered.length && source.amount === null) anomalies.push({ code: "UNVERIFIABLE_BASE", detail: "Null source amount prevents comparison of revision 1 to source." });
    if (chain.length && chain[0].revision === 1) { if (chain[0].priorAmount === null) anomalies.push({ code: "UNVERIFIABLE_BASE", adjustmentId: chain[0].id, revision: 1, detail: "Null first priorAmount prevents comparison to source." }); else if (source.amount !== null && cents(chain[0].priorAmount) !== cents(source.amount)) anomalies.push({ code: "BASE_SOURCE_DISCONTINUITY", adjustmentId: chain[0].id, revision: 1, detail: "Revision 1 priorAmount differs from immutable source amount." }); }
    for (let i = 1; i < chain.length; i++) { const prev = chain[i - 1], curr = chain[i]; if (curr.revision === prev.revision + 1 && curr.priorAmount !== null && cents(curr.priorAmount) !== cents(prev.amount)) anomalies.push({ code: "PRIOR_VALUE_DISCONTINUITY", adjustmentId: curr.id, revision: curr.revision, detail: "priorAmount differs from preceding revision snapshot." }); }
    const totals = new Map<string, Map<string, bigint>>(), add = (employee: string, date: string, amount: bigint) => { const dates = totals.get(employee) ?? new Map<string, bigint>(); dates.set(date, (dates.get(date) ?? zero()) + amount); totals.set(employee, dates); };
    if (source.amount !== null) add(source.employeeId, source.businessDate, cents(source.amount));
    let difference = zero(); for (const row of all) { const delta = cents(row.difference); difference += delta; add(row.employeeId, row.businessDate, delta); }
    const effective = source.amount === null ? null : cents(source.amount) + all.reduce((sum, row) => sum + cents(row.difference), zero());
    results.push({ sourceId: source.id, sourceEmployeeId: source.employeeId, sourceBusinessDate: source.businessDate, sourceAmountCents: source.amount === null ? null : cents(source.amount).toString(), adjustmentDifferenceCents: difference.toString(), canonicalEffectiveCents: effective === null ? null : effective.toString(), helperUnresolvedCount: (source.amount === null ? 1 : 0) + all.filter(row => row.priorAmount === null).length, employeeDateTotalsCents: Object.fromEntries([...totals].map(([e, dates]) => [e, Object.fromEntries([...dates].map(([d, v]) => [d, v.toString()]))])), anomalies });
  }
  for (const row of sales.filter(item => !bySource.has(item.sourceId))) results.push({ sourceId: row.sourceId, sourceEmployeeId: row.employeeId, sourceBusinessDate: row.businessDate, sourceAmountCents: null, adjustmentDifferenceCents: cents(row.difference).toString(), canonicalEffectiveCents: null, helperUnresolvedCount: row.priorAmount === null ? 1 : 0, employeeDateTotalsCents: { [row.employeeId]: { [row.businessDate]: cents(row.difference).toString() } }, anomalies: [{ code: "ORPHAN_ADJUSTMENT", adjustmentId: row.id, revision: row.revision, detail: "No source row was supplied; source effective amount cannot be established." }] });
  for (const row of adjustments.filter(item => item.sourceType !== "SALES")) results.push({ sourceId: row.sourceId, sourceEmployeeId: row.employeeId, sourceBusinessDate: row.businessDate, sourceAmountCents: null, adjustmentDifferenceCents: "0", canonicalEffectiveCents: null, helperUnresolvedCount: 0, employeeDateTotalsCents: {}, anomalies: [{ code: "EXCLUDED_SOURCE_TYPE", adjustmentId: row.id, revision: row.revision, detail: "Non-SALES adjustment excluded from SALES calculation." }] });
  return results;
}

/** Totals facts by their individually recorded employee and business date. */
export function aggregateSalesCommissionByEmployee(rows: readonly CommissionFactResult[]) {
  const totals = new Map<string, Map<string, bigint>>();
  for (const row of rows) for (const [employee, dates] of Object.entries(row.employeeDateTotalsCents)) for (const [date, amount] of Object.entries(dates)) { const byDate = totals.get(employee) ?? new Map<string, bigint>(); byDate.set(date, (byDate.get(date) ?? zero()) + BigInt(amount)); totals.set(employee, byDate); }
  return Object.fromEntries([...totals].map(([employee, dates]) => [employee, Object.fromEntries([...dates].map(([date, value]) => [date, formatCents(value)]))]));
}
/** Arithmetic-only fixture utility; does not model persisted allocation kinds. */
export function calculateBalanceFixture(earned: string, allocated: string) { const e = cents(earned), a = cents(allocated); return { earned: formatCents(e), paid: formatCents(a), unpaid: formatCents(e - a) }; }
