"use client";

import { useState } from "react";
import { ConfirmationDialog } from "@/components/common/confirmation-dialog";
import { DataTable } from "@/components/common/data-table";
import { Button } from "@/components/ui/button";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { checkInventoryPreviewSize, parseInventoryWorkbook } from "@/lib/inventory-workbook";
import type { CommissionInput, CommissionPreview } from "@/lib/employee-commission-workbook";
import { confirmCommissionWorkbook, previewCommissionWorkbook } from "../workbook-actions";
import { formatSettlementMoney } from "@/lib/financial-settlement-format";

const headers = ["Product Name", "Brand", "Sales Commission"];

export function CommissionWorkbookForm() {
  const [filename, setFilename] = useState("");
  const [input, setInput] = useState<CommissionInput[]>([]);
  const [rows, setRows] = useState<CommissionPreview[]>([]);
  const [issues, setIssues] = useState<{ row: number; message: string }[]>([]);
  const [preview, setPreview] = useState<{ token: string; key: string }>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useUnsavedChanges(input.length > 0 && !notice);

  async function select(file?: File) {
    setInput([]); setRows([]); setIssues([]); setPreview(undefined); setNotice(""); setError("");
    if (!file) return;
    setBusy(true);
    try {
      const parsed = await parseInventoryWorkbook(file);
      if (parsed.headers.length !== headers.length || parsed.headers.some((value, index) => value !== headers[index])) {
        throw new Error("Use the template headers Product Name, Brand and Sales Commission in that order.");
      }
      const next = parsed.rows.map(row => ({ row: row.rowNumber, values: row.values, formula: row.formulaColumns.length > 0 }));
      checkInventoryPreviewSize(next);
      setFilename(file.name);
      setInput(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read the workbook.");
    } finally { setBusy(false); }
  }

  async function validate() {
    setBusy(true); setError(""); setNotice(""); setPreview(undefined);
    try {
      const result = await previewCommissionWorkbook(input, filename);
      if ("error" in result) setError(result.error ?? "Could not preview the workbook.");
      else {
        setRows(result.previews); setIssues(result.errors);
        if (result.token) setPreview({ token: result.token, key: crypto.randomUUID() });
      }
    } catch { setError("The preview could not finish. Try again."); }
    finally { setBusy(false); }
  }

  async function save() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const result = await confirmCommissionWorkbook(input, filename, preview.token, preview.key);
      if ("error" in result) setError(result.error ?? "Could not confirm the update.");
      else {
        setNotice(`Updated ${result.changed} commission rates.`);
        setPreview(undefined); setConfirm(false); setInput([]); setRows([]);
      }
    } catch { setError("The result could not be confirmed. Retry this same preview."); }
    finally { setBusy(false); }
  }

  const changed = rows.filter(row => row.current !== row.proposed).length;
  const unchanged = rows.length - changed;
  const unknown = rows.filter(row => row.proposed === null).length;
  const explicitZero = rows.filter(row => row.proposed === "0.00").length;
  const steps = ["Download template", "Upload workbook", "Validate & preview", "Confirm update"];
  const currentStep = notice ? 4 : preview || rows.length || issues.length ? 3 : input.length ? 2 : 1;
  return <div className="space-y-4">
    <ol aria-label="Workbook update steps" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {steps.map((step, index) => <li key={step} className={`rounded-lg border px-3 py-2 text-xs ${index + 1 < currentStep ? "border-primary/30 bg-primary/5 text-primary" : index + 1 === currentStep ? "border-primary bg-card font-semibold" : "bg-card text-muted-foreground"}`}>
        <span className="mr-2 tabular-nums">0{index + 1}</span>{step}
      </li>)}
    </ol>
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">Match exact product and brand names. Blank commission means not configured; enter 0 for an explicit zero commission.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button nativeButton={false} render={<a href="/sales/product-commissions/workbook/template" download />} size="sm" variant="outline">Download template</Button>
        <span className="text-xs text-muted-foreground">Start from the commission-only template.</span>
      </div>
      <label className="grid gap-1.5 text-sm font-medium">Upload Excel workbook
        <input className="min-h-11 w-full rounded-lg border bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium" type="file" accept=".xlsx" disabled={busy} onChange={event => void select(event.target.files?.[0])} />
        {filename && <span className="text-xs font-normal text-muted-foreground">Selected: {filename}</span>}
      </label>
      <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
        <Button size="sm" variant="outline" disabled={busy || !input.length} onClick={() => void validate()}>Validate &amp; preview</Button>
        <Button size="sm" disabled={busy || !preview} onClick={() => { setError(""); setConfirm(true); }}>Confirm update</Button>
      </div>
      {error && !confirm && <p role="alert" className="text-destructive">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
    {issues.length > 0 && <ul role="alert" className="max-h-48 overflow-auto rounded-lg border p-3 text-sm text-destructive">
      {issues.map((issue, index) => <li key={issue.row + ":" + index}>{issue.row ? `Row ${issue.row}: ` : ""}{issue.message}</li>)}
    </ul>}
    {rows.length > 0 && <>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {[["Matched items", rows.length], ["Changed", changed], ["Unknown", unknown], ["Explicit zero", explicitZero], ["Unchanged", unchanged], ["Validation errors", issues.length]]
          .map(([label, count]) => <div key={label} className="rounded-lg border bg-card p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 text-sm font-semibold tabular-nums">{count}</dd></div>)}
      </dl>
      <DataTable page={1} pageSize={rows.length} pageHref={() => "#"} hidePagination
      columns={[{ key: "row", header: "Excel row" }, { key: "product", header: "Product / brand" },
        { key: "current", header: "Current commission" }, { key: "proposed", header: "Proposed commission" }, { key: "result", header: "Update" }]}
      rows={rows.map(row => ({ id: row.variantId || row.productId, cells: {
        row: row.row, product: row.brand ? row.product + " / " + row.brand : row.product,
        current: row.current ? formatSettlementMoney(row.current) : "Not configured",
        proposed: row.proposed ? formatSettlementMoney(row.proposed) : "Not configured",
        result: row.current === row.proposed ? "Unchanged" : "Will update",
      } }))} />
    </>}
    <ConfirmationDialog open={confirm} title="Update catalogue commissions?" description="Reviewed rates apply to future postings."
      confirmLabel="Confirm update" pending={busy} tone="neutral" onConfirm={() => void save()} onCancel={() => setConfirm(false)}>
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </ConfirmationDialog>
  </div>;
}
