import { collectionCents, collectionDate } from "@/lib/collection-money";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amountPattern = /^\d{1,10}(?:\.\d{1,2})?$/;

export type SalePaymentEvidence = { kind: "RECEIPT" | "REFUND" | "RECORDING_ERROR"; reference: string };
export type SalePaymentEntry = {
  amount: string; date: string; collectorEmployeeId: string; method: "CASH" | "BANK_TRANSFER"; notes?: string;
};
export type SalePaymentCorrectionCommand = {
  saleId: string; requestKey: string; expectedUpdatedAt: string; reason: string;
} & (
  | { kind: "ADVANCE"; nextAdvance: string; monthlyAmount: string; firstDueDate: string; evidence: SalePaymentEvidence }
  | { kind: "REPLAN"; monthlyAmount: string; firstDueDate: string }
  | { kind: "ADD_PAYMENT"; payment: SalePaymentEntry; evidence: SalePaymentEvidence }
  | { kind: "REVERSE_PAYMENT"; paymentId: string; expectedPaymentUpdatedAt: string; monthlyAmount: string; firstDueDate: string; evidence: SalePaymentEvidence }
  | { kind: "REPLACE_PAYMENT"; paymentId: string; expectedPaymentUpdatedAt: string; monthlyAmount: string; firstDueDate: string; payment: SalePaymentEntry; evidence?: SalePaymentEvidence }
);

function validMoney(value: string, allowZero = false) {
  return typeof value === "string" && amountPattern.test(value) && (collectionCents(value) ?? -1) >= (allowZero ? 0 : 1);
}

function validPayment(payment: SalePaymentEntry) {
  return Boolean(payment && validMoney(payment.amount) && collectionDate(payment.date) &&
    typeof payment.collectorEmployeeId === "string" && payment.collectorEmployeeId.length > 0 && payment.collectorEmployeeId.length <= 100 &&
    (payment.method === "CASH" || payment.method === "BANK_TRANSFER") &&
    (payment.notes === undefined || typeof payment.notes === "string" && payment.notes.length <= 1_000));
}

export function validateSalePaymentCorrectionCommand(input: unknown): input is SalePaymentCorrectionCommand {
  if (!input || typeof input !== "object") return false;
  const command = input as SalePaymentCorrectionCommand;
  if (typeof command.saleId !== "string" || !command.saleId || command.saleId.length > 100 || !uuid.test(command.requestKey) ||
      typeof command.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(command.expectedUpdatedAt)) ||
      typeof command.reason !== "string" || command.reason.trim().length < 1 || command.reason.trim().length > 2_000) return false;
  const validEvidence = (evidence: SalePaymentEvidence | undefined) => Boolean(evidence &&
    ["RECEIPT", "REFUND", "RECORDING_ERROR"].includes(evidence.kind) && typeof evidence.reference === "string" &&
    evidence.reference.trim().length <= 200 && (evidence.kind === "RECORDING_ERROR" || evidence.reference.trim().length > 0));
  if ("evidence" in command && command.evidence !== undefined && !validEvidence(command.evidence)) return false;
  if (command.kind === "ADVANCE") return validEvidence(command.evidence) && validMoney(command.nextAdvance, true) && validMoney(command.monthlyAmount) && Boolean(collectionDate(command.firstDueDate));
  if (command.kind === "REPLAN") return validMoney(command.monthlyAmount) && Boolean(collectionDate(command.firstDueDate));
  if (command.kind === "ADD_PAYMENT") return validEvidence(command.evidence) && validPayment(command.payment);
  if (command.kind === "REPLACE_PAYMENT") return validPayment(command.payment) && validMoney(command.monthlyAmount) && Boolean(collectionDate(command.firstDueDate));
  if (command.kind === "REVERSE_PAYMENT") return validEvidence(command.evidence) && typeof command.paymentId === "string" && command.paymentId.length > 0 &&
    typeof command.expectedPaymentUpdatedAt === "string" && Number.isFinite(Date.parse(command.expectedPaymentUpdatedAt)) && validMoney(command.monthlyAmount) && Boolean(collectionDate(command.firstDueDate));
  return false;
}

export function salePaymentEvidenceAllows(kind: SalePaymentEvidence["kind"], change: "INCREASE" | "DECREASE" | "NONE") {
  if (change === "NONE") return kind === "RECORDING_ERROR";
  if (change === "INCREASE") return kind === "RECEIPT";
  return kind === "REFUND" || kind === "RECORDING_ERROR";
}
