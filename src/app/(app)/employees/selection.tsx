"use client";
import Link from "next/link";
import { Download, Eye, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { selectionActionClass } from "@/components/common/data-table-selection-toolbar";
import { useRecordSelection } from "@/components/common/record-selection-provider";
import { notify } from "@/lib/notify";

export function ExportLinks({ scope, filters, label = "Export" }: { scope: string; filters: Record<string, string>; label?: string }) {
  return <DropdownMenu>
    <DropdownMenuTrigger render={<Button variant="outline" size="sm" type="button"><Download />{label}</Button>} />
    <DropdownMenuContent align="end">
      {["csv", "xlsx"].map(format => <DropdownMenuItem key={format} nativeButton={false} render={<a
        href={"/employees/export?" + new URLSearchParams({ ...filters, scope, format })} />}>{format === "csv" ? "Download CSV" : "Download Excel"}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}
export function EmployeeSelection({ back }: { back: string }) {
  const { selectedIds } = useRecordSelection();
  const id = selectedIds.length === 1 ? selectedIds[0] : null;
  async function download(format: string) {
    try {
      const response = await fetch("/employees/export", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ format, ids: selectedIds }) });
      if (!response.ok) throw new Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "selected-employees." + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { notify.error("Could not export the selected employees."); }
  }
  return <>
    {id && <>
      <Link className={selectionActionClass} href={"/employees/" + id + "?" + new URLSearchParams({ back })}><Eye />View</Link>
      <Link className={selectionActionClass} href={"/employees/" + id + "/edit?" + new URLSearchParams({ back })}><Pencil />Edit</Link>
    </>}
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" className={selectionActionClass}><Download />Export Selected</button>} />
      <DropdownMenuContent>
        <DropdownMenuItem onClick={() => void download("csv")}>Download CSV</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void download("xlsx")}>Download Excel</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </>;
}
