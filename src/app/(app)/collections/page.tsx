import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { connection } from "next/server";
import {
  Banknote,
  CalendarClock,
  CircleDollarSign,
  History,
  Layers,
  Plus,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { Prisma } from "@/generated/prisma/client";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { PageHeader } from "@/components/layout/page-header";
import { AppHeaderDetails } from "@/components/layout/app-header-details";
import { directoryLinks } from "@/lib/directory-pagination";
import {
  DirectoryContent,
  PageWorkspace,
} from "@/components/layout/page-workspace";
import {
  DataTable,
  type DataTableColumn,
  type DataTableRow,
} from "@/components/common/data-table";
import { CollectionsToolbar } from "./collections-toolbar";
import { buttonVariants } from "@/components/ui/button";
import { UnsavedChangesLink } from "@/components/common/unsaved-changes-guard";
import { requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import {
  collectionDay,
  collectionDate,
  collectionDayMs,
  compareAllocationToInstallmentDue,
} from "@/lib/collection-money";
import { readCollectionSale } from "@/lib/collections";
import { operationalEmployeeOptions } from "@/lib/employee-dates";
import {
  batchHistory,
  collectionDue,
  collectionOverview,
  paymentDetails,
  paymentHistory,
  type PaymentHistoryRow,
} from "@/lib/collection-views";
import { Skeleton } from "@/components/ui/skeleton";
import { collectionReturnTo } from "./collection-navigation";
import { CollectionForm } from "./collection-form";
import {
  CollectionStats,
  CollectionStatsProvider,
  CollectionStatsToggle,
} from "./collection-stats";
import { CollectionTabs, collectionTabs } from "./collection-tabs";
import { ExpenseAttributionDialog } from "./expense-attribution-dialog";

type Params = Record<string, string | string[] | undefined>;
const currency = new Intl.NumberFormat("en-LK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const timestamp = new Intl.DateTimeFormat("en-LK", {
  timeZone: "Asia/Colombo",
  dateStyle: "medium",
  timeStyle: "short",
});
const money = (value: { toString(): string } | number | null) =>
  value === null ? "â€”" : `LKR ${currency.format(Number(value))}`;
const text = (params: Params, key: string) =>
  typeof params[key] === "string" ? params[key].slice(0, 100).trim() : "";

export function CollectionsLoading() {
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">Loading collectionsâ€¦</span>
      <Skeleton className="h-10" />
      <Skeleton className="h-48" />
    </div>
  );
}

export default function CollectionsPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  return (
    <Suspense fallback={<CollectionsLoading />}>
      <CollectionsContent searchParams={searchParams} />
    </Suspense>
  );
}

const paymentColumns: DataTableColumn[] = [
  { key: "bill", header: "Bill", sortable: true },
  { key: "customer", header: "Customer" },
  { key: "date", header: "Collection date", sortable: true },
  {
    key: "amount",
    header: "Amount",
    sortable: true,
    align: "right",
    className: "tabular-nums",
  },
  { key: "method", header: "Method" },
  { key: "type", header: "Type" },
  { key: "collector", header: "Collected by" },
  { key: "status", header: "Status" },
];

const methodLabel = (method: string | null) =>
  method === "CASH"
    ? "Cash"
    : method === "BANK_TRANSFER"
      ? "Bank transfer"
      : "Not recorded";

function PaymentMethodBadge({ method }: { method: string | null }) {
  const tone =
    method === "CASH"
      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
      : method === "BANK_TRANSFER"
        ? "border-sky-500/25 bg-sky-500/10 text-sky-800 dark:text-sky-300"
        : "border-border bg-muted/40 text-muted-foreground";
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}
    >
      {methodLabel(method)}
    </span>
  );
}

function PaymentTypeBadge({ type }: { type: string }) {
  const tone =
    type === "Individual"
      ? "border-violet-500/25 bg-violet-500/10 text-violet-800 dark:text-violet-300"
      : type === "Multiple payment"
        ? "border-indigo-500/25 bg-indigo-500/10 text-indigo-800 dark:text-indigo-300"
        : type === "Batch"
          ? "border-blue-500/25 bg-blue-500/10 text-blue-800 dark:text-blue-300"
          : "border-border bg-muted/40 text-muted-foreground";
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}
    >
      {type}
    </span>
  );
}

function PaymentStatusBadge({ status }: { status: string }) {
  const posted = status === "POSTED";
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${posted ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-destructive/20 bg-destructive/10 text-destructive"}`}
    >
      {posted ? "Posted" : "Voided"}
    </span>
  );
}
function collectionHref(
  params: Record<string, string>,
  changes: Record<string, string>,
) {
  const query = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value) query.set(key, value);
    else query.delete(key);
  }
  return query.size ? "/collections?" + query.toString() : "/collections";
}
function paymentRows(
  rows: PaymentHistoryRow[],
  params: Record<string, string>,
): DataTableRow[] {
  return rows.map((row) => {
    const href = row.sale
      ? collectionHref(params, { view: "payments", payment: row.id })
      : undefined;
    return {
      id: row.id,
      href,
      cells: {
        bill: row.sale ? (
          <Link
            href={href!}
            className="font-semibold underline-offset-2 hover:text-primary hover:underline"
          >
            {row.sale.billNumber}
          </Link>
        ) : (
          <span className="block text-muted-foreground" title={row.id}>
            Archived sale
            <span className="block max-w-36 wrap-anywhere text-[11px]">
              Payment {row.id}
            </span>
          </span>
        ),
        date: (
          <span className="whitespace-nowrap font-medium tabular-nums">
            {collectionDay(row.paymentDate)}
          </span>
        ),
        amount: (
          <span
            className={`font-semibold tabular-nums ${row.status === "VOIDED" ? "text-muted-foreground line-through decoration-destructive/60" : "text-foreground"}`}
          >
            {money(row.amount)}
          </span>
        ),
        customer: row.sale
          ? (row.sale.customerSnapshot ?? row.sale.customer).fullName
          : "Historical payment",
        method: <PaymentMethodBadge method={row.method} />,
        type: (
          <PaymentTypeBadge
            type={
              row.collectionBatch.submissionId
                ? "Multiple payment"
                : row.collectionBatch.kind === "INDIVIDUAL"
                  ? "Individual"
                  : row.collectionBatch.kind === "BATCH"
                    ? "Batch"
                    : "Historical group"
            }
          />
        ),
        collector: row.collectedBy.fullName,
        status: <PaymentStatusBadge status={row.status} />,
      },
    };
  });
}

function SummaryFields({ fields }: { fields: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t bg-muted/20 p-4 text-xs sm:grid-cols-3 xl:grid-cols-4">
      {fields.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="mt-1 wrap-anywhere text-sm font-semibold tabular-nums">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function CollectionIdentity({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <ReceiptText className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-lg leading-6 font-semibold tracking-tight">
              {title}
            </h2>
            <div className="mt-1 wrap-anywhere text-xs text-muted-foreground">
              {description}
            </div>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          {actions}
        </div>
      </div>
      {children}
    </section>
  );
}

async function PaymentDetail({
  id,
  params,
}: {
  id: string;
  params: Record<string, string>;
}) {
  const payment = await paymentDetails(id);
  const returnTo = params.receipt
    ? ""
    : collectionReturnTo(params.returnTo, "");
  const back = returnTo || collectionHref(params, { payment: "" });
  const backLabel =
    returnTo && !params.receipt
      ? "Back to Collections"
      : "Back to Payment History";
  if (!payment || !payment.sale)
    return (
      <PageHeader
        title="Payment unavailable"
        actions={<HeaderBackLink href={back}>{backLabel}</HeaderBackLink>}
      />
    );
  const customer = payment.sale.customerSnapshot ?? payment.sale.customer;
  return (
    <>
      <CollectionIdentity
        title="Collection details"
        description={customer.fullName + ", Bill " + payment.sale.billNumber}
        actions={
          <>
            <Link
              className={buttonVariants({ size: "sm", variant: "outline" })}
              href={
                "/sales?" + new URLSearchParams({ q: payment.sale.billNumber })
              }
            >
              View sale
            </Link>
            {(payment.collectionBatch.kind !== "INDIVIDUAL" ||
              payment.collectionBatch.submissionId) &&
              !params.receipt && (
                <Link
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                  href={collectionHref(
                    {},
                    {
                      view: "payments",
                      receipt:
                        payment.collectionBatch.submissionId ??
                        payment.collectionBatch.id,
                      returnTo: back,
                    },
                  )}
                >
                  View collection group
                </Link>
              )}
            <HeaderBackLink href={back}>{backLabel}</HeaderBackLink>
          </>
        }
      >
        {payment.status === "POSTED" && payment.collectionExpense?.gt(0) && (
          <div className="flex flex-wrap items-center gap-2 border-t p-3">
            <span className="text-xs text-muted-foreground">
              Classification: {payment.collectionExpenseType ?? "Unclassified"}{" "}
              Â· Vehicle:{" "}
              {payment.collectionExpenseVehicle
                ? `${payment.collectionExpenseVehicle.name} Â· ${payment.collectionExpenseVehicle.registrationNumber}`
                : "Not attributed"}
            </span>
            <ExpenseAttributionDialog
              source="PAYMENT"
              id={payment.id}
              day={collectionDay(payment.paymentDate)}
              amount={money(payment.collectionExpense)}
              description={payment.expenseDescription ?? ""}
              type={payment.collectionExpenseType}
              vehicleId={payment.collectionExpenseVehicleId}
              vehicleLabel={
                payment.collectionExpenseVehicle
                  ? `${payment.collectionExpenseVehicle.name} Â· ${payment.collectionExpenseVehicle.registrationNumber}`
                  : null
              }
              version={payment.expenseAttributionVersion}
            />
          </div>
        )}
        <SummaryFields
          fields={[
            ["Amount", money(payment.amount)],
            ["Method", methodLabel(payment.method)],
            [
              "Status",
              <span
                key="status"
                className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${payment.status === "POSTED" ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-destructive/20 bg-destructive/10 text-destructive"}`}
              >
                {payment.status === "POSTED" ? "Posted" : "Voided"}
              </span>,
            ],
            ["Collection date", collectionDay(payment.paymentDate)],
            ["Collected by", payment.collectedBy.fullName],
            ["Recorded by", payment.collectionBatch.enteredBy.username],
            ["Recorded at", timestamp.format(payment.createdAt)],
            [
              "Salesman (current assignment)",
              payment.sale.salesEmployee?.fullName ?? "Not recorded",
            ],
            ...(payment.collectionExpense === null
              ? []
              : ([
                  ["Collection expense", money(payment.collectionExpense)],
                  ["Commission allocation", money(payment.commissionAmount)],
                ] satisfies [string, ReactNode][])),
          ]}
        />
        <div className="space-y-1 border-t p-3 text-xs">
          <p className="wrap-anywhere text-muted-foreground">
            Payment reference {payment.id}
          </p>
          {payment.notes && (
            <>
              <h3 className="font-semibold">Notes or reference</h3>
              <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                {payment.notes}
              </p>
            </>
          )}
          {payment.expenseDescription && (
            <>
              <h3 className="font-semibold">Expense description</h3>
              <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                {payment.expenseDescription}
              </p>
            </>
          )}
        </div>
      </CollectionIdentity>
      <h3 className="text-sm font-semibold">Payment History</h3>
      <DataTable
        page={1}
        pageSize={payment.allocations.length || 1}
        pageHref={() => back}
        hidePagination
        nowrap
        columns={[
          { key: "installment", header: "Installment" },
          { key: "due", header: "Due date" },
          { key: "amount", header: "Allocated amount", align: "right" },
          { key: "status", header: "Status" },
        ]}
        rows={payment.allocations.map((item) => ({
          id: item.id,
          cells: {
            installment: "Installment " + item.installment.installmentNumber,
            due: collectionDay(item.installment.dueDate),
            amount: (
              <span className="font-semibold tabular-nums">
                {money(item.amount)}
              </span>
            ),
            status: (() => {
              const status =
                compareAllocationToInstallmentDue(
                  item.amount.toString(),
                  item.installment.scheduledAmount.toString(),
                ) ?? "Amount unavailable";
              const tone =
                status === "Exact Payment"
                  ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : status === "Overpaid"
                    ? "border-sky-500/20 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                    : status === "Underpaid"
                      ? "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                      : "border-border bg-muted/40 text-muted-foreground";
              return (
                <span
                  className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}
                >
                  {status}
                </span>
              );
            })(),
          },
        }))}
        emptyTitle="No allocation recorded"
      />
    </>
  );
}

async function CollectionGroup({ id, back }: { id: string; back?: string }) {
  const submission = await prisma.collectionSubmission.findUnique({
    where: { id },
    select: {
      createdAt: true,
      enteredBy: { select: { username: true } },
      batches: {
        orderBy: [{ collectionDate: "asc" }, { id: "asc" }],
        select: {
          collectionDate: true,
          commissionSource: {
            select: {
              gross: true,
              entryExpenses: true,
              net: true,
              rate: true,
              amount: true,
            },
          },
          payments: {
            select: {
              id: true,
              amount: true,
              method: true,
              status: true,
              paymentDate: true,
              sale: { select: { billNumber: true } },
              collectedBy: { select: { fullName: true } },
            },
          },
        },
      },
    },
  });
  if (submission) {
    const payments = submission.batches.flatMap((row) =>
      row.payments.map((payment) => ({
        ...payment,
        date: row.collectionDate,
        commission: row.commissionSource,
      })),
    );
    const posted = payments.filter((row) => row.status === "POSTED");
    const sumAmount = (rows: typeof posted) =>
      rows.reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
    const sumCommission = (
      field: "gross" | "entryExpenses" | "net" | "amount",
    ) =>
      submission.batches.reduce(
        (sum, row) => sum.plus(row.commissionSource?.[field] ?? 0),
        new Prisma.Decimal(0),
      );
    const collectors = [
      ...new Set(payments.map((row) => row.collectedBy.fullName)),
    ];
    const dates = [...new Set(payments.map((row) => collectionDay(row.date)))];
    const knownMethods = posted.every((row) => row.method !== null);
    const methodTotal = (method: "CASH" | "BANK_TRANSFER") =>
      knownMethods
        ? money(sumAmount(posted.filter((row) => row.method === method)))
        : "Not recorded";
    const rate = submission.batches.find((row) => row.commissionSource)
      ?.commissionSource?.rate;
    return (
      <CollectionIdentity
        title="Multiple payments for one bill"
        description={`Reference ${id}`}
        actions={
          <HeaderBackLink href={back ?? "/collections?view=payments"}>
            {back ? "Back to Collections" : "Back to Payment History"}
          </HeaderBackLink>
        }
      >
        <SummaryFields
          fields={[
            ["Payment dates", dates.join(", ") || "Not recorded"],
            ["Collectors", collectors.join(", ") || "Not recorded"],
            ["Payments", payments.length],
            ["Total posted", money(sumAmount(posted))],
            ["Cash", methodTotal("CASH")],
            ["Bank transfer", methodTotal("BANK_TRANSFER")],
            ["Recorded by", submission.enteredBy.username],
            ["Recorded at", timestamp.format(submission.createdAt)],
            ["Gross", money(sumCommission("gross"))],
            ["Expenses", money(sumCommission("entryExpenses"))],
            ["Net", money(sumCommission("net"))],
            ...(rate
              ? [
                  [
                    `Collection commission (${rate.toFixed(2)}%)`,
                    money(sumCommission("amount")),
                  ] as [string, ReactNode],
                ]
              : []),
          ]}
        />
      </CollectionIdentity>
    );
  }
  const group = await prisma.collectionBatch.findUnique({
    where: { id },
    select: {
      sharedExpenseType: true,
      sharedExpenseVehicleId: true,
      expenseAttributionVersion: true,
      sharedExpenseVehicle: {
        select: { name: true, registrationNumber: true },
      },
      collectionDate: true,
      createdAt: true,
      kind: true,
      submissionId: true,
      enteredBy: { select: { username: true } },
      commissionSource: {
        select: {
          gross: true,
          entryExpenses: true,
          sharedExpense: true,
          sharedDescription: true,
          net: true,
          rate: true,
          amount: true,
        },
      },
      payments: {
        select: {
          id: true,
          amount: true,
          method: true,
          status: true,
          sale: { select: { billNumber: true } },
          collectedBy: { select: { fullName: true } },
        },
      },
    },
  });
  if (!group) return null;
  const total = group.payments
    .filter((row) => row.status === "POSTED")
    .reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
  const collectors = [
    ...new Set(group.payments.map((row) => row.collectedBy.fullName)),
  ];
  const posted = group.payments.filter((row) => row.status === "POSTED");
  const knownMethods = posted.every((row) => row.method !== null);
  const commission = group.commissionSource;
  const methodTotal = (method: string) =>
    knownMethods
      ? money(
          posted
            .filter((row) => row.method === method)
            .reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0)),
        )
      : "Not recorded";
  return (
    <CollectionIdentity
      title={
        group.kind === "INDIVIDUAL" ? "Collection details" : "Batch details"
      }
      description={
        (group.kind === null ? "Historical group Â· " : "") + "Reference " + id
      }
      actions={
        <HeaderBackLink
          href={
            back ??
            (group.kind === "INDIVIDUAL"
              ? "/collections?view=payments"
              : "/collections?view=batches")
          }
        >
          {back
            ? "Back to Collections"
            : group.kind === "INDIVIDUAL"
              ? "Back to Payment History"
              : "Back to Batch History"}
        </HeaderBackLink>
      }
    >
      <SummaryFields
        fields={[
          ["Collection date", collectionDay(group.collectionDate)],
          ["Collector", collectors.join(", ") || "Not recorded"],
          ["Payments", group.payments.length],
          ["Total posted", money(total)],
          ["Cash", methodTotal("CASH")],
          ["Bank transfer", methodTotal("BANK_TRANSFER")],
          ["Recorded by", group.enteredBy.username],
          ["Recorded at", timestamp.format(group.createdAt)],
          ...(commission
            ? ([
                ["Original gross collections", money(commission.gross)],
                ["Entry expenses", money(commission.entryExpenses)],
                ["Shared expense", money(commission.sharedExpense)],
                ["Original net collections", money(commission.net)],
                [
                  "Original commission (" + commission.rate.toFixed(2) + "%)",
                  money(commission.amount),
                ],
              ] satisfies [string, ReactNode][])
            : []),
        ]}
      />
      {commission?.sharedDescription && (
        <p className="wrap-anywhere border-t p-3 text-xs">
          {commission.sharedDescription}
        </p>
      )}
      {commission?.sharedExpense.gt(0) && (
        <div className="flex flex-wrap items-center gap-2 border-t p-3">
          <span className="text-xs text-muted-foreground">
            Shared expense classification:{" "}
            {group.sharedExpenseType ?? "Unclassified"} Â· Vehicle:{" "}
            {group.sharedExpenseVehicle
              ? `${group.sharedExpenseVehicle.name} Â· ${group.sharedExpenseVehicle.registrationNumber}`
              : "Not attributed"}
          </span>
          <ExpenseAttributionDialog
            source="BATCH"
            id={id}
            day={collectionDay(group.collectionDate)}
            amount={money(commission.sharedExpense)}
            description={commission.sharedDescription ?? ""}
            type={group.sharedExpenseType}
            vehicleId={group.sharedExpenseVehicleId}
            vehicleLabel={
              group.sharedExpenseVehicle
                ? `${group.sharedExpenseVehicle.name} Â· ${group.sharedExpenseVehicle.registrationNumber}`
                : null
            }
            version={group.expenseAttributionVersion}
          />
        </div>
      )}
    </CollectionIdentity>
  );
}

async function CollectionsContent({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  await connection();
  await requireUser();
  const params = await searchParams;
  const view =
    collectionTabs.find(([key]) => key === text(params, "view"))?.[0] ??
    "overview";
  const today = collectionDay();
  const query = text(params, "q");
  const employee = text(params, "employee");
  const receipt = text(params, "receipt");
  const record = text(params, "record");
  const bill = text(params, "bill");
  const payment = text(params, "payment");
  const showForm = record !== "" || text(params, "mode") === "record";
  const filter = Object.fromEntries(
    Object.entries(params).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const collectorsPromise = payment
    ? Promise.resolve([])
    : prisma.employee.findMany({
        where: { isActive: true },
        orderBy: [{ fullName: "asc" }, { id: "asc" }],
        select: { id: true, fullName: true, resignationDate: true },
      });
  const direction = text(params, "direction") === "asc" ? "asc" : "desc";
  const sort = text(params, "sort") || "date";
  const links = directoryLinks("/collections", filter);
  const sortHref = (key: string, next: "asc" | "desc") => {
    const values = new URLSearchParams({
      ...filter,
      sort: key,
      direction: next,
    });
    values.delete("page");
    return "/collections?" + values;
  };
  const fullDirectory = !showForm && !receipt && !payment;
  const tableProps = { ...links, nowrap: true, fillHeight: fullDirectory };
  const back = collectionReturnTo(params.returnTo);
  const backView = new URL(back, "http://localhost").searchParams.get("view");
  const activeView =
    (receipt || showForm || payment) && params.returnTo
      ? (backView ?? "overview")
      : view;
  const from =
    text(params, "period") === "today"
      ? collectionDate(today)
      : collectionDate(text(params, "from"));
  const end =
    text(params, "period") === "today"
      ? collectionDate(today)
      : collectionDate(text(params, "to"));
  const paymentFilters: Parameters<typeof paymentHistory>[0] = {
    query,
    employee,
    from,
    to: end ? new Date(end.valueOf() + collectionDayMs) : null,
    method: text(params, "method"),
    kind: text(params, "kind"),
    status: text(params, "status"),
    receipt,
    bill,
    direction,
    sort,
  };
  const overviewPromise =
    !showForm && view === "overview" && !payment
      ? collectionOverview(today)
      : Promise.resolve(null);
  const overviewPaymentsPromise =
    !showForm && view === "overview" && !payment
      ? paymentHistory(
          { ...paymentFilters, status: "POSTED" },
          { size: "10" },
        )
      : Promise.resolve(null);
  const duePromise =
    !showForm && view === "due" && !payment
      ? collectionDue(query, employee, text(params, "period"), params)
      : Promise.resolve(null);
  const batchesPromise =
    !showForm && view === "batches" && !payment
      ? batchHistory(query, employee, params)
      : Promise.resolve(null);
  const paymentsPromise =
    !showForm && view === "payments" && !payment
      ? paymentHistory(paymentFilters, params)
      : Promise.resolve(null);
  const initialSalePromise =
    showForm && record ? readCollectionSale(record, today) : Promise.resolve(null);
  const formSettingsPromise = showForm
    ? prisma.employeeCommissionSettings.findUniqueOrThrow({
        where: { id: 1 },
        select: { collectionRate: true, driverDailyAmount: true, version: true },
      })
    : Promise.resolve(null);
  const [collectors, overviewValues, overviewPayments, dueData, batchesData, paymentsData, initialSale, formSettings] =
    await Promise.all([
      collectorsPromise,
      overviewPromise,
      overviewPaymentsPromise,
      duePromise,
      batchesPromise,
      paymentsPromise,
      initialSalePromise,
      formSettingsPromise,
    ]);
  const overviewMetrics = overviewValues
    ? [
        {
          label: "Today's collections",
          value: money(overviewValues.today ?? 0),
          Icon: Banknote,
          tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
        },
        {
          label: "Payments recorded today",
          value: String(overviewValues.count),
          Icon: History,
          tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        },
        {
          label: "This month",
          value: money(overviewValues.month ?? 0),
          Icon: CalendarClock,
          tone: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
        },
        {
          label: "Collectible outstanding",
          value: money(overviewValues.outstanding),
          Icon: Wallet,
          tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
        },
      ]
    : [];
  let content: ReactNode;
  let recordCount = 0;
  if (showForm) {
    const initial = initialSale;
    const settings = formSettings!;
    content = (
      <CollectionForm
        key={record || "individual"}
        today={today}
        collectors={operationalEmployeeOptions(collectors, today)}
        commissionRate={settings.collectionRate.toFixed(2)}
        currentDriverRate={settings.driverDailyAmount.toFixed(2)}
        settingsVersion={settings.version}
        initialBill={initial}
        returnHref={back}
      />
    );
  } else if (view === "payments" && payment) {
    content = <PaymentDetail id={payment} params={filter} />;
  } else if (view === "overview") {
    const values = overviewValues!;
    const { rows: recent, window } = overviewPayments!;
    recordCount = window.totalRows;
    content = (
      <>
        {Number(values.suspended) > 0 && (
          <Link
            href="/collections?view=due&period=suspended"
            className="inline-flex text-xs text-amber-800 underline dark:text-amber-300"
          >
            Suspended outstanding debt Â· {money(values.suspended)}
          </Link>
        )}
        <DataTable
          {...tableProps}
          page={1}
          pageSize={10}
          hidePagination
          columns={paymentColumns}
          sort={sort}
          direction={direction}
          sortHref={sortHref}
          rows={paymentRows(recent.slice(0, 10), {
            returnTo: collectionHref(filter, {}),
          })}
          emptyTitle={
            query ? "No matching payments" : "No collections recorded"
          }
          emptyDescription={
            query ? undefined : "Recorded payments will appear here."
          }
        />
      </>
    );
  } else if (view === "due") {
    const { rows, window } = dueData!;
    recordCount = window.totalRows;
    const columns: DataTableColumn[] = [
      { key: "bill", header: "Bill" },
      { key: "customer", header: "Customer" },
      { key: "outstanding", header: "Outstanding", align: "right" },
      { key: "overdue", header: "Overdue", align: "right" },
      { key: "today", header: "Due today", align: "right" },
      { key: "next", header: "Next unpaid due" },
      { key: "regular", header: "Regular installment", align: "right" },
      { key: "status", header: "Status" },
      { key: "action", header: "Action" },
    ];
    content = (
      <DataTable
        {...tableProps}
        {...window}
        columns={columns}
        rows={rows.map((row) => ({
          id: row.id,
          cells: {
            bill: (
              <>
                <strong className="font-semibold">{row.bill}</strong>
              </>
            ),
            customer: (
              <span className="block max-w-56 whitespace-normal wrap-anywhere">
                {row.customer}
              </span>
            ),
            outstanding: (
              <strong className="tabular-nums">{money(row.outstanding)}</strong>
            ),
            overdue: (
              <span
                className={
                  Number(row.overdue) > 0
                    ? "inline-flex rounded-md bg-amber-500/10 px-2 py-1 font-semibold text-amber-800 tabular-nums dark:text-amber-300"
                    : "tabular-nums text-muted-foreground"
                }
              >
                {money(row.overdue)}
              </span>
            ),
            today: (
              <span
                className={`tabular-nums ${Number(row.dueToday) > 0 ? "font-semibold text-sky-700 dark:text-sky-300" : "text-muted-foreground"}`}
              >
                {money(row.dueToday)}
              </span>
            ),
            next: (
              <span className="whitespace-nowrap font-medium tabular-nums">
                {collectionDay(row.nextDue)}
              </span>
            ),
            regular: (
              <span className="font-medium tabular-nums">
                {money(row.regular)}
              </span>
            ),
            status: (
              <span
                className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${row.suspended ? "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:text-amber-300" : Number(row.overdue) > 0 ? "border-orange-500/20 bg-orange-500/10 text-orange-800 dark:text-orange-300" : Number(row.dueToday) > 0 ? "border-sky-500/20 bg-sky-500/10 text-sky-800 dark:text-sky-300" : "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"}`}
              >
                {row.suspended
                  ? "Suspended"
                  : Number(row.overdue) > 0
                    ? "Overdue"
                    : Number(row.dueToday) > 0
                      ? "Due today"
                      : "Upcoming"}
              </span>
            ),
            action: (
              <Link
                className={buttonVariants({ size: "sm", variant: "outline" })}
                href={collectionHref(
                  {},
                  {
                    mode: "record",
                    record: row.id,
                    returnTo: collectionHref(filter, {}),
                  },
                )}
              >
                <CircleDollarSign aria-hidden="true" />
                {row.suspended ? "Review suspension" : "Record Collection"}
              </Link>
            ),
          },
        }))}
        emptyTitle="No collectible bills"
      />
    );
  } else if (view === "batches") {
    const { rows, window } = batchesData!;
    recordCount = window.totalRows;
    const columns: DataTableColumn[] = [
      { key: "reference", header: "Batch reference" },
      { key: "date", header: "Collection date" },
      { key: "collector", header: "Collector" },
      { key: "count", header: "Payments", align: "right" },
      { key: "total", header: "Total posted", align: "right" },
      { key: "recorded", header: "Recorded by" },
    ];
    content = (
      <DataTable
        {...tableProps}
        {...window}
        columns={columns}
        rows={rows.map((row) => {
          const posted = row.payments.filter(
            (payment) => payment.status === "POSTED",
          );
          const sum = (method?: string) =>
            posted
              .filter((payment) => !method || payment.method === method)
              .reduce(
                (total, payment) => total.plus(payment.amount),
                new Prisma.Decimal(0),
              );
          const people = [
            ...new Set(
              row.payments.map((payment) => payment.collectedBy.fullName),
            ),
          ];
          const href = collectionHref(
            {},
            {
              view: "payments",
              receipt: row.id,
              returnTo: collectionHref(filter, {}),
            },
          );
          return {
            id: row.id,
            href,
            cells: {
              reference: (
                <Link
                  className="block max-w-52 truncate font-semibold underline-offset-2 hover:text-primary hover:underline"
                  href={href}
                  title={row.id}
                >
                  {row.id}
                </Link>
              ),
              date: (
                <span className="whitespace-nowrap font-medium tabular-nums">
                  {collectionDay(row.collectionDate)}
                </span>
              ),
              collector: (
                <span className="block max-w-52 whitespace-normal wrap-anywhere">
                  {people.join(", ") || "â€”"}
                </span>
              ),
              count: (
                <span className="inline-flex min-w-8 justify-center rounded-full border bg-muted/40 px-2 py-0.5 text-xs font-semibold tabular-nums">
                  {row.payments.length}
                </span>
              ),
              total: <strong className="tabular-nums">{money(sum())}</strong>,
              recorded: (
                <>
                  {row.enteredBy.username}
                  <span className="block text-muted-foreground">
                    {timestamp.format(row.createdAt)}
                  </span>
                </>
              ),
            },
          };
        })}
        emptyTitle="No matching batches"
      />
    );
  } else {
    const { rows, window } = paymentsData!;
    recordCount = window.totalRows;
    content = (
      <DataTable
        {...tableProps}
        {...window}
        columns={paymentColumns}
        rows={paymentRows(rows, filter)}
        sort={sort}
        direction={direction}
        sortHref={sortHref}
        emptyTitle="No matching payments"
      />
    );
  }
  const actions = (
    <>
      {!showForm && (
        <Link
          href={collectionHref(
            {},
            { mode: "record", returnTo: collectionHref(filter, {}) },
          )}
          className={`${buttonVariants({ size: "sm" })} h-9`}
        >
          <Plus />
          Record Collection
        </Link>
      )}
      <UnsavedChangesLink
        href={
          "/collections/batch?returnTo=" +
          encodeURIComponent(showForm ? back : collectionHref(filter, {}))
        }
        className={`${buttonVariants({ variant: "outline", size: "sm" })} h-9`}
      >
        <Layers />
        Batch Collection
      </UnsavedChangesLink>
      {showForm && (
        <HeaderBackLink className="h-9" href={back}>Back to Collections</HeaderBackLink>
      )}
    </>
  );
  const hasStats = !showForm && view === "overview" && !payment && !receipt;
  const workspace = (
    <>
      <AppHeaderDetails
        title={showForm ? "Record Collection" : undefined}
        count={showForm || receipt || payment ? undefined : recordCount}
        countLabel={
          showForm || receipt || payment
            ? undefined
            : view === "due"
              ? "bills"
              : view === "batches"
                ? "batches"
                : "payments"
        }
      />
      <PageWorkspace
        scrollMode={fullDirectory ? "table" : "content"}
        header={
          <>
            {hasStats && (
              <CollectionStats>
                {overviewMetrics.map(({ label, value, Icon, tone }) => {
                  const currencyValue = value.startsWith("LKR ");
                  return (
                    <div
                      key={label}
                      className="flex min-h-[68px] min-w-0 items-center gap-3 rounded-xl border bg-card px-3 py-2.5"
                    >
                      <span
                        className={`grid size-9 shrink-0 place-items-center rounded-lg ${tone}`}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs leading-5 font-semibold tracking-tight tabular-nums sm:text-lg">
                          {currencyValue ? (
                            <>
                              <span className="mr-1 sm:mr-1.5">LKR</span>
                              <span className="whitespace-nowrap">
                                {value.slice(4)}
                              </span>
                            </>
                          ) : (
                            value
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground">{label}</p>
                      </div>
                    </div>
                  );
                })}
              </CollectionStats>
            )}
            <CollectionTabs view={activeView} />
          </>
        }
      >
        <DirectoryContent enabled={fullDirectory}>
          {receipt && !payment && !showForm && view === "payments" && (
            <CollectionGroup
              id={receipt}
              back={collectionReturnTo(params.returnTo, "") || undefined}
            />
          )}
          {!showForm && !payment && (
            <CollectionFilters
              key={`${view}:${employee}:${text(params, "period")}:${text(params, "method")}:${text(params, "kind")}:${text(params, "status")}:${text(params, "from")}:${text(params, "to")}`}
              view={view}
              collectors={collectors}
              actions={
                <>
                  {!receipt && actions}
                  {hasStats && (
                    <div className="ml-auto flex shrink-0 items-center">
                      <CollectionStatsToggle />
                    </div>
                  )}
                </>
              }
            />
          )}
          {content}
        </DirectoryContent>
      </PageWorkspace>
    </>
  );
  return !showForm ? (
    <CollectionStatsProvider>{workspace}</CollectionStatsProvider>
  ) : (
    workspace
  );
}

function CollectionFilters({
  view,
  collectors,
  actions,
}: {
  view: string;
  collectors: { id: string; fullName: string }[];
  actions: ReactNode;
}) {
  return (
    <CollectionsToolbar view={view} collectors={collectors} actions={actions} />
  );
}
