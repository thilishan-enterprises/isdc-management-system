"use client";

import { useCallback } from "react";
import {
  AppSearchSelect,
  type AppSearchOption,
} from "@/components/common/app-search-select";
import { searchSaleCustomers } from "../actions";

export function SaleCustomerSearch({
  value,
  onChange,
  disabled,
}: {
  value: AppSearchOption | null;
  onChange: (value: AppSearchOption | null) => void;
  disabled?: boolean;
}) {
  const search = useCallback((query: string) => searchSaleCustomers(query), []);
  return (
    <AppSearchSelect
      id="find-existing-customer"
      label="Find an existing customer"
      value={value}
      onChange={onChange}
      search={search}
      placeholder="Search existing customers"
      searchPlaceholder="Search by name, NIC, mobile, bill or address"
      emptyMessage="No matching customers. You can enter a new customer's details below."
      disabled={disabled}
    />
  );
}
