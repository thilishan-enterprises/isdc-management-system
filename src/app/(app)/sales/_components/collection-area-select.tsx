"use client";

import { useCallback } from "react";
import { AppSearchSelect, type AppSearchOption } from "@/components/common/app-search-select";
import { searchSaleCollectionAreas } from "../actions";

export function CollectionAreaSelect({
  id = "collection-area",
  value,
  onChange,
  disabled,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const selected: AppSearchOption | null = value ? { value, label: value } : null;
  const search = useCallback((query: string) => searchSaleCollectionAreas(query), []);
  return <AppSearchSelect
    id={id}
    label="Collection Area"
    value={selected}
    onChange={(option) => onChange(option?.label ?? "")}
    search={search}
    placeholder="Select or create an area"
    searchPlaceholder="Search collection areas"
    emptyMessage="No saved collection areas match"
    createOptionLabel={(query) => `Create area: ${query}`}
    onCreateOption={onChange}
    clearable
    disabled={disabled}
  />;
}
