"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppInput } from "@/components/common/app-input";
import { AppSelect } from "@/components/common/app-select";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { searchProductOptions } from "./actions";
import { AppDatePicker } from "@/components/common/app-date-picker";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ToolbarFilterPopover } from "@/components/common/toolbar-filter-popover";

export function InventoryMenu({ label, links, iconOnly }: { label: string; links: { href: string; label: string }[]; iconOnly?: boolean }) {
  return <DropdownMenu>
    <DropdownMenuTrigger render={<Button type="button" size={iconOnly ? "icon-sm" : "lg"} variant={iconOnly ? "ghost" : "outline"} aria-label={label}>
      {iconOnly ? <Ellipsis aria-hidden="true" /> : <>{label}<ChevronDown className="size-3" aria-hidden="true" /></>}
    </Button>} />
    <DropdownMenuContent align="end" className="w-max min-w-40">
      {links.map(link => <DropdownMenuItem key={link.href} render={<Link href={link.href} />} nativeButton={false}>{link.label}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function InventoryAdvancedFilters({ action, values, fields, resetHref }: {
  action: string; values: Record<string, string>; fields: { name: string; label: string; type?: string; options?: AppSearchOption[] }[]; resetHref: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const currentQuery = searchParams.toString();
  const [seenQuery, setSeenQuery] = useState(currentQuery);
  const [cleared, setCleared] = useState(false);
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState(false);
  if (seenQuery !== currentQuery) {
    setSeenQuery(currentQuery);
    setCleared(false);
  }
  const active = cleared ? 0 : fields.filter(field =>
    values[field.name] && values[field.name] !== field.options?.[0]?.value).length;
  return <ToolbarFilterPopover active={active} buttonClassName="h-9" open={open} onOpenChange={setOpen}>
      <form action={action} className="mt-3 space-y-3" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const query = new URLSearchParams(currentQuery);
        query.delete("page");
        if (String(form.get("brand") ?? "").trim() !== searchParams.get("brand")) query.delete("brandExact");
        if (String(form.get("category") ?? "").trim() !== searchParams.get("category")) query.delete("categoryExact");
        for (const {name, options} of fields) {
          const value = String(form.get(name) ?? "").trim();
          if (value && value !== options?.[0]?.value) query.set(name,value); else query.delete(name);
        }
        setOpen(false);
        router.push(query.size ? `${action}?${query}` : action,{scroll:false});
      }}>
        {fields.map(({ name, label, type, options }) => {
          const initial = cleared ? "" : values[name] ?? "";
          return <label htmlFor={`inventory-filter-${name}`} className="block min-w-0 space-y-1.5 text-xs font-medium" key={JSON.stringify([name,initial,revision])}><span className="block">{label}</span>
            {type === "date" ? <InventoryFilterDate name={name} initial={initial} /> :
              type === "brand" || type === "category" ? <EntityFilter name={name} label={label} kind={type} initial={initial} /> :
              options ? <EnumFilter name={name} options={options} initial={initial} /> :
              <AppInput id={`inventory-filter-${name}`} name={name} type={type || "text"} defaultValue={initial} maxLength={150} />}
          </label>;
        })}
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <Button type="button" variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => {
            setCleared(true);
            setRevision(current => current + 1);
            const [path, defaults] = resetHref.split("?");
            const query = new URLSearchParams(defaults);
            const search = searchParams.get("q");
            if (search) query.set("q",search);
            router.push(query.size ? `${path}?${query}` : path,{scroll:false});
          }}>Clear all</Button>
          <Button type="submit" size="sm">Apply filters</Button>
        </div>
      </form>
  </ToolbarFilterPopover>;
}

const searchFilterBrands = async (query: string) => (await searchProductOptions("brand", query, true)).map(({name}) => ({value:name,label:name}));
const searchFilterCategories = async (query: string) => (await searchProductOptions("category", query, true)).map(({name}) => ({value:name,label:name}));

function EntityFilter({ name, label, kind, initial }: { name: string; label: string; kind: "brand" | "category"; initial: string }) {
  const [value, setValue] = useState<AppSearchOption | null>(initial ? {value:initial,label:initial} : null);
  return <><input type="hidden" name={name} value={value?.value ?? ""} />
    <AppSearchSelect id={`inventory-filter-${name}`} label={label} value={value} onChange={setValue} clearable
      placeholder={`Any ${kind}`} searchPlaceholder={`Search ${kind === "brand" ? "brands" : "categories"}`}
      search={kind === "brand" ? searchFilterBrands : searchFilterCategories} /></>;
}

function EnumFilter({ name, options, initial }: { name: string; options: AppSearchOption[]; initial: string }) {
  const [value, setValue] = useState(options.some(option => option.value === initial) ? initial : options[0].value);
  return <><input type="hidden" name={name} value={value} />
    <AppSelect id={`inventory-filter-${name}`} alignItemWithTrigger={false} value={value} onValueChange={setValue} options={options} /></>;
}

function InventoryFilterDate({ name, initial }: { name: string; initial: string }) {
  const [value, setValue] = useState(initial);
  return <>
    <input type="hidden" name={name} value={value} />
    <AppDatePicker id={`inventory-filter-${name}`} value={value} onChange={setValue} allowTyping />
  </>;
}
