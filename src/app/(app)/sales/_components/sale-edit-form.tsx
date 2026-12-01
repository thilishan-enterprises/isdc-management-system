"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Save } from "lucide-react";
import { AppSelect } from "@/components/common/app-select";
import { useFormDirtyState, useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { notify } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { MAX_SALE_NOTES_LENGTH } from "../_lib/sale-edit";
import { updateSaleMetadata } from "../management-actions";

type SaleEditDetails = {
  id: string;
  billNumber: string;
  saleDate: string;
  status: string;
  updatedAt: string;
  notes: string;
  salesEmployeeId: string;
  salesEmployee: { fullName: string; isActive: boolean } | null;
  customer: {
    fullName: string;
    nic: string;
    mobile: string;
    additionalMobile: string | null;
    address: string;
    area: string | null;
  };
  totalAmount: string;
  advancePayment: string;
  outstandingAmount: string;
  items: Array<{
    id: string;
    productName: string;
    brandName: string | null;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  installments: Array<{
    id: string;
    installmentNumber: number;
    dueDate: string;
    scheduledAmount: string;
  }>;
  payments: Array<{
    id: string;
    paymentDate: string;
    amount: string;
    status: string;
    collectedBy: string;
  }>;
};

type EditableValues = { notes: string; salesEmployeeId: string };

function formatLKR(value: string) {
  return new Intl.NumberFormat("en-LK", {
    style: "currency",
    currency: "LKR",
    minimumFractionDigits: 2,
  }).format(Number(value));
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-LK", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date(value));
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium">{value}</dd>
    </div>
  );
}

export function SaleEditForm({
  sale,
  employees,
  role,
  returnTo,
}: {
  sale: SaleEditDetails;
  employees: Array<{ id: string; fullName: string }>;
  role: "ADMIN" | "STAFF";
  returnTo: string;
}) {
  const router = useRouter();
  const initialValues = useMemo<EditableValues>(
    () => ({ notes: sale.notes, salesEmployeeId: sale.salesEmployeeId }),
    [sale.notes, sale.salesEmployeeId],
  );
  const [values, setValues] = useState(initialValues);
  const [adminPassword, setAdminPassword] = useState("");
  const [saved, setSaved] = useState(false);
  const [nextDestination, setNextDestination] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const dirty = useFormDirtyState(initialValues, values) && !saved;
  const salespersonOptions = useMemo(() => {
    const options = employees.map((employee) => ({
      value: employee.id,
      label: employee.fullName,
    }));
    if (
      sale.salesEmployeeId &&
      sale.salesEmployee &&
      !employees.some((employee) => employee.id === sale.salesEmployeeId)
    ) {
      options.unshift({
        value: sale.salesEmployeeId,
        label: `${sale.salesEmployee.fullName} (Inactive)`,
      });
    }
    return [{ value: "unassigned", label: "Unassigned" }, ...options];
  }, [employees, sale.salesEmployee, sale.salesEmployeeId]);
  const discard = useCallback(() => {
    setValues(initialValues);
    setAdminPassword("");
  }, [initialValues]);
  useUnsavedChanges(dirty, { onDiscard: discard });

  useEffect(() => {
    if (saved && nextDestination) router.push(nextDestination);
  }, [nextDestination, router, saved]);

  function save() {
    if (pending) return;
    if (values.notes.trim().length > MAX_SALE_NOTES_LENGTH) {
      notify.error("Notes are too long", {
        description: `Use ${MAX_SALE_NOTES_LENGTH.toLocaleString()} characters or fewer.`,
      });
      return;
    }
    if (role === "STAFF" && !adminPassword.trim()) {
      notify.error("Administrator authorization required", {
        description: "Enter an active administrator's password to save changes.",
      });
      return;
    }

    startTransition(async () => {
      try {
        const result = await updateSaleMetadata({
          id: sale.id,
          notes: values.notes,
          salesEmployeeId: values.salesEmployeeId,
          originalUpdatedAt: sale.updatedAt,
          adminPassword: role === "STAFF" ? adminPassword : undefined,
        });
        if (!result.success) {
          notify.error("Unable to update sale", {
            description: result.error ?? "Please try again.",
          });
          return;
        }
        if (!result.changed) {
          notify.info("No changes to save");
          setAdminPassword("");
          return;
        }
        notify.success("Sale updated successfully", {
          description: `Bill ${sale.billNumber} was updated.`,
        });
        setSaved(true);
        setNextDestination(returnTo);
      } catch {
        notify.error("Unable to update sale", {
          description: "Please try again.",
        });
      }
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Sales Management
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Edit Sale</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Update notes or salesperson assignment for bill {sale.billNumber}.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => router.push(returnTo)}>
          <ArrowLeft className="size-4" />
          Back to Sales
        </Button>
      </div>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Sale summary</CardTitle>
          <CardDescription>Financial and customer details are read-only.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <ReadOnlyField label="Bill Number" value={sale.billNumber} />
            <ReadOnlyField label="Sale Date" value={formatDate(sale.saleDate)} />
            <ReadOnlyField label="Status" value={sale.status.replaceAll("_", " ")} />
            <ReadOnlyField label="Customer" value={sale.customer.fullName} />
            <ReadOnlyField label="NIC" value={sale.customer.nic} />
            <ReadOnlyField label="Primary Mobile" value={sale.customer.mobile} />
            <ReadOnlyField label="Additional Mobile" value={sale.customer.additionalMobile ?? "—"} />
            <ReadOnlyField label="Collection Area" value={sale.customer.area ?? "—"} />
            <ReadOnlyField label="Current Salesperson" value={sale.salesEmployee?.fullName ?? "Unassigned"} />
            <div className="sm:col-span-2 lg:col-span-4">
              <ReadOnlyField label="Address" value={sale.customer.address} />
            </div>
            <ReadOnlyField label="Sale Total" value={formatLKR(sale.totalAmount)} />
            <ReadOnlyField label="Advance" value={formatLKR(sale.advancePayment)} />
            <ReadOnlyField label="Outstanding Balance" value={formatLKR(sale.outstandingAmount)} />
            <ReadOnlyField label="Installments" value={sale.installments.length.toLocaleString("en-LK")} />
          </dl>
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card size="sm">
          <CardHeader className="border-b"><CardTitle>Products</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto px-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/40 text-muted-foreground"><tr><th className="px-3 py-2">Product</th><th className="px-3 py-2">Brand</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Unit Price</th><th className="px-3 py-2 text-right">Total</th></tr></thead>
              <tbody>{sale.items.map((item) => <tr key={item.id} className="border-b last:border-0"><td className="px-3 py-2 font-medium">{item.productName}</td><td className="px-3 py-2">{item.brandName ?? "—"}</td><td className="px-3 py-2 text-right tabular-nums">{item.quantity}</td><td className="px-3 py-2 text-right tabular-nums">{formatLKR(item.unitPrice)}</td><td className="px-3 py-2 text-right font-medium tabular-nums">{formatLKR(item.lineTotal)}</td></tr>)}</tbody>
            </table>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader className="border-b"><CardTitle>Payment history</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto px-0">
            {sale.payments.length ? <table className="w-full text-left text-xs"><thead className="border-b bg-muted/40 text-muted-foreground"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Collected By</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Amount</th></tr></thead><tbody>{sale.payments.map((payment) => <tr key={payment.id} className="border-b last:border-0"><td className="px-3 py-2 whitespace-nowrap">{formatDate(payment.paymentDate)}</td><td className="px-3 py-2">{payment.collectedBy}</td><td className="px-3 py-2">{payment.status}</td><td className="px-3 py-2 text-right font-medium tabular-nums">{formatLKR(payment.amount)}</td></tr>)}</tbody></table> : <p className="px-3 py-4 text-sm text-muted-foreground">No payment history.</p>}
          </CardContent>
        </Card>
      </div>

      <Card size="sm">
        <CardHeader className="border-b"><CardTitle>Installment schedule</CardTitle></CardHeader>
        <CardContent className="max-h-72 overflow-auto px-0">
          {sale.installments.length ? <table className="w-full text-left text-xs"><thead className="sticky top-0 border-b bg-card text-muted-foreground"><tr><th className="px-3 py-2">Installment</th><th className="px-3 py-2">Due Date</th><th className="px-3 py-2 text-right">Scheduled Amount</th></tr></thead><tbody>{sale.installments.map((installment) => <tr key={installment.id} className="border-b last:border-0"><td className="px-3 py-2 tabular-nums">#{installment.installmentNumber}</td><td className="px-3 py-2">{formatDate(installment.dueDate)}</td><td className="px-3 py-2 text-right font-medium tabular-nums">{formatLKR(installment.scheduledAmount)}</td></tr>)}</tbody></table> : <p className="px-3 py-4 text-sm text-muted-foreground">No installment schedule.</p>}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Editable information</CardTitle>
          <CardDescription>Only these fields can be changed in this version.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="salesEmployeeId">Salesperson</label>
            <AppSelect
              value={values.salesEmployeeId || "unassigned"}
              onValueChange={(value) => setValues((current) => ({ ...current, salesEmployeeId: value === "unassigned" ? "" : value }))}
              options={salespersonOptions}
              disabled={pending}
            />
          </div>
          <div className="space-y-1.5 lg:row-span-2">
            <div className="flex items-center justify-between gap-2"><label className="text-sm font-medium" htmlFor="saleNotes">Sale Notes</label><span className="text-xs text-muted-foreground">{values.notes.trim().length}/{MAX_SALE_NOTES_LENGTH}</span></div>
            <textarea id="saleNotes" value={values.notes} disabled={pending} maxLength={MAX_SALE_NOTES_LENGTH} onChange={(event) => setValues((current) => ({ ...current, notes: event.target.value }))} className="min-h-32 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50" placeholder="Optional notes about this sale" />
          </div>
          {role === "STAFF" && <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor="adminPassword">Administrator Password</label><input id="adminPassword" type="password" autoComplete="current-password" value={adminPassword} disabled={pending} onChange={(event) => setAdminPassword(event.target.value)} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50" /><p className="text-xs text-muted-foreground">An active administrator must approve this update.</p></div>}
        </CardContent>
        <div className="flex flex-wrap justify-end gap-2 border-t bg-muted/30 px-4 py-3">
          <Button type="button" variant="outline" disabled={pending} onClick={() => router.push(returnTo)}>Cancel</Button>
          <Button type="button" disabled={pending} onClick={save}><Save className="size-4" />{pending ? "Saving..." : "Save Changes"}</Button>
        </div>
      </Card>
    </div>
  );
}
