export const draftWorkflows = ["SALE", "CUSTOMER", "COLLECTION", "BATCH"] as const;
export type DraftWorkflow = typeof draftWorkflows[number];
export const draftPayloadVersion = 1;
export const draftCapacity = 20;
const defaultDraftBytes = 512 * 1024;
export const collectionDraftBytes = 1024 * 1024;
export const draftRetentionMs = 7 * 24 * 60 * 60 * 1000;
export const draftIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Check = (value: unknown) => boolean;
const str = (max: number): Check => value => typeof value === "string" && value.length <= max &&
  !value.includes("\0") && value.isWellFormed();
const oneOf = (...choices: string[]): Check => value => typeof value === "string" && choices.includes(value);
const nullable = (check: Check): Check => value => value === null || check(value);
const optional = (check: Check): Check => value => value === undefined || check(value);
const list = (check: Check): Check => value => Array.isArray(value) && value.length <= 100 && value.every(check);
const shape = (fields: Record<string, Check>): Check => value => {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).every(key => Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, check]) => check(record[key]));
};

const id = str(150);
const date = str(10);
const money = str(32);
const uuidV4 = (value: unknown) => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const driver = optional(oneOf("assign", "decline", "suggested"));
const method = oneOf("CASH", "BANK_TRANSFER");
const choice = nullable(shape({ value: id, label: str(250) }));
const expense = shape({
  amount: money, description: str(1000), type: optional(oneOf("FUEL", "OTHER", "GENERAL")), vehicleId: optional(id),
});
const entry = (batch: boolean) => shape({
  key: id, saleId: id, billNumber: str(100), amount: money, method, notes: str(1000),
  revision: str(64),
  ...(batch ? {} : { expense: optional(expense), day: optional(date), employeeId: optional(id),
    driverDecision: driver, vehicleId: optional(id) }),
});
const collection = (batch: boolean) => shape({
  day: date, employee: id, driverDecision: driver, vehicleId: id, saleId: nullable(id),
  billNumber: str(100), revision: str(64), amount: money, method, notes: str(1000), editing: nullable(id),
  entries: list(entry(batch)),
  driverRate: optional(money),
  ...(batch ? { sharedExpense: expense } : { recordingMode: oneOf("SINGLE", "MULTIPLE"), expense }),
});
const schemas: Record<DraftWorkflow, Check> = {
  SALE: shape({
    requestKey: optional(uuidV4),
    billNumber: str(100), customerName: str(150), customerAddress: str(500), customerNic: str(32),
    customerMobile: str(32), customerAdditionalMobile: str(32), selectedCustomerId: nullable(id),
    lookupCustomerId: optional(nullable(id)),
    customerArea: str(150), customerGuarantor: str(2000), salesEmployeeId: id, driverDecision: driver,
    vehicleId: id, saleDate: date, firstInstallmentDate: date, advancePayment: money, notes: str(2000),
    monthlyInstallmentAmount: money, profileUpdateRequested: value => typeof value === "boolean",
    driverRate: optional(money),
    selectedItems: list(shape({
      key: id, productId: id, productBrandId: nullable(id), productName: str(250), brandName: nullable(str(250)),
      quantity: value => Number.isSafeInteger(value) && Number(value) >= 0, unitPrice: money,
    })),
    productInput: optional(nullable(shape({ category: choice, brand: choice, product: choice, price: money, quantity: str(12) }))),
  }),
  CUSTOMER: shape({
    fullName: str(150), nic: str(32), mobile: str(32), additionalMobile: str(32),
    address: str(500), area: str(150), guarantorDetails: str(2000), notes: str(2000),
  }),
  COLLECTION: collection(false),
  BATCH: collection(true),
};

export function isDraftWorkflow(value: unknown): value is DraftWorkflow {
  return draftWorkflows.some(workflow => workflow === value);
}

export function encodeDraftPayload(workflow: DraftWorkflow, payload: unknown): string | null {
  if (!schemas[workflow](payload)) return null;
  const serialized = JSON.stringify(payload);
  const limit = workflow === "COLLECTION" ? collectionDraftBytes : defaultDraftBytes;
  return new TextEncoder().encode(serialized).length <= limit ? serialized : null;
}

export function canUseDrafts(role: unknown) {
  // All four underlying entry points currently share the same role policy.
  return role === "ADMIN" || role === "STAFF";
}
