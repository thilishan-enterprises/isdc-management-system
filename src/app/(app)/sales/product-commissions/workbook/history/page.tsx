import { Suspense } from "react";
import { connection } from "next/server";
import { requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { directoryLinks, directoryWindow } from "@/lib/directory-pagination";
import { HeaderBackLink } from "@/components/common/header-back-link";
import { DataTable } from "@/components/common/data-table";

const path = "/sales/product-commissions/workbook/history";
const timestamp = new Intl.DateTimeFormat("en-LK", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Colombo",
});
type Props = { searchParams: Promise<{ page?: string; size?: string }> };

export default function WorkbookHistoryPage(props: Props) {
  return <Suspense fallback={<p role="status">Loading commission workbook history…</p>}><History {...props} /></Suspense>;
}

async function History({ searchParams }: Props) {
  await connection();
  await requireUser();
  const params = await searchParams;
  const where = { kind: "SALES_COMMISSION_IMPORT" };
  const window = directoryWindow(params, await prisma.inventoryCommand.count({ where }));
  const records = await prisma.inventoryCommand.findMany({
    where, skip: window.skip, take: window.take, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, createdAt: true, filename: true, result: true, actor: { select: { username: true } } },
  });
  return <section className="space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="font-semibold">Commission workbook history</h1>
      <HeaderBackLink href="/sales/product-commissions/workbook">Update commissions</HeaderBackLink>
    </header>
    <DataTable {...window} {...directoryLinks(path, params)}
      columns={[{ key: "workbook", header: "Workbook" }, { key: "date", header: "Posted" },
        { key: "actor", header: "Posted by" }, { key: "rows", header: "Rows" }, { key: "changed", header: "Updated rates" }]}
      rows={records.map(record => {
        const result = record.result as { rows?: number; items?: number };
        return { id: record.id, cells: { workbook: record.filename ?? "—",
          date: timestamp.format(record.createdAt), actor: record.actor.username,
          rows: result.rows ?? 0, changed: result.items ?? 0,
        } };
      })} />
  </section>;
}
