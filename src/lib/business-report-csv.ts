import type { BusinessReport } from "@/lib/business-reports";
import type { ReportCategory } from "@/lib/business-report-policy";

const columns: Record<ReportCategory, { key: string; label: string; numeric?: boolean }[]> = {
  overview: [
    { key: "bill", label: "Bill" }, { key: "customer", label: "Customer" }, { key: "date", label: "Sale date" },
    { key: "status", label: "Status" }, { key: "total", label: "Contract value (LKR)", numeric: true },
  ],
  sales: [
    { key: "bill", label: "Bill" }, { key: "customer", label: "Customer" }, { key: "date", label: "Sale date" },
    { key: "status", label: "Status" }, { key: "quantity", label: "Effective quantity", numeric: true },
    { key: "total", label: "Contract value (LKR)", numeric: true }, { key: "advance", label: "Advance (LKR)", numeric: true },
    { key: "outstanding", label: "Current due (LKR)", numeric: true },
  ],
  collections: [
    { key: "bill", label: "Bill" }, { key: "collector", label: "Collector" }, { key: "date", label: "Payment date" },
    { key: "status", label: "Status" }, { key: "method", label: "Method" }, { key: "amount", label: "Receipt value (LKR)", numeric: true },
    { key: "expense", label: "Recorded expense (LKR)", numeric: true }, { key: "batch", label: "Receipt group" },
  ],
  receivables: [
    { key: "bill", label: "Bill" }, { key: "customer", label: "Customer" }, { key: "installmentNumber", label: "Installment" },
    { key: "due_date", label: "Due date" }, { key: "scheduled", label: "Scheduled (LKR)", numeric: true },
    { key: "allocated", label: "Posted allocation (LKR)", numeric: true }, { key: "unpaid", label: "Unpaid obligation (LKR)", numeric: true },
    { key: "agingBand", label: "Aging band" },
  ],
  "employee-commission": [
    { key: "event_type", label: "Event" }, { key: "employee", label: "Employee (current label)" }, { key: "employee_status", label: "Current status" }, { key: "business_date", label: "Earning date" },
    { key: "payment_date", label: "Payment date" }, { key: "posted_at", label: "Posted at" }, { key: "event_status", label: "Kind / status" },
    { key: "amount", label: "Signed amount (LKR)", numeric: true }, { key: "reference", label: "Source reference" }, { key: "context", label: "Source context" },
  ],
  inventory: [
    { key: "product", label: "Product" }, { key: "variant", label: "Variant / pool" }, { key: "initialized", label: "Quantity initialization" }, { key: "stock_status", label: "Current stock status" }, { key: "known_cost", label: "Known current cost (LKR)", numeric: true }, { key: "type", label: "Movement type" },
    { key: "direction", label: "Direction" }, { key: "quantity", label: "Magnitude", numeric: true }, { key: "signed_quantity", label: "Stock effect", numeric: true },
    { key: "stored_cost", label: "Stored cost magnitude (LKR)", numeric: true }, { key: "business_date", label: "Business date" }, { key: "recorded_at", label: "Recorded at" }, { key: "posting_order", label: "Posting order" }, { key: "sale_id", label: "Sale id" }, { key: "sale_item_id", label: "Sale item id" }, { key: "correction_id", label: "Correction id" }, { key: "source_movement_id", label: "Source movement id" }, { key: "return_disposition_id", label: "Return disposition id" }, { key: "reason", label: "Movement description" },
  ],
  "vehicle-expense": [
    { key: "source_type", label: "Source type" }, { key: "id", label: "Source id" }, { key: "vehicle", label: "Vehicle" }, { key: "business_date", label: "Business date" },
    { key: "recorded_at", label: "Recorded at" }, { key: "type", label: "Type" }, { key: "amount", label: "Known amount (LKR)", numeric: true },
    { key: "cost_status", label: "Cost status" }, { key: "status", label: "Payment status" }, { key: "description", label: "Description" },
    { key: "registration", label: "Registration" }, { key: "last_maintenance_date", label: "Last recorded maintenance date" }, { key: "latest_recorded_maintenance", label: "Latest maintenance event" }, { key: "next_maintenance_date", label: "Next scheduled maintenance" }, { key: "maintenance_status", label: "Current schedule status" },
  ],
};

const numericValue = /^-?\d+(?:\.\d+)?$/;
function csvCell(value: string | number, numeric: boolean) {
  let text = String(value);
  if (!(numeric && numericValue.test(text)) && /^[\t\r\n\v\f\u0020\u00a0\ufeff]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function businessReportCsv(report: BusinessReport) {
  const schema = columns[report.filters.category];
  return [schema.map(({ label }) => csvCell(label, false)).join(","),
    ...report.rows.map((row) => schema.map(({ key, numeric }) => csvCell(row.cells[key] ?? "", Boolean(numeric))).join(",")),
  ].join("\r\n");
}
