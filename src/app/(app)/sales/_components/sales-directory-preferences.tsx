"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  applySalesColumnSelectionToQuery,
  type SalesOptionalColumn,
} from "../_lib/sales-directory";

type Preferences = {
  optionalColumns: SalesOptionalColumn[];
  statisticsVisible: boolean;
  applyColumns: (columns: SalesOptionalColumn[]) => boolean;
  setStatisticsVisible: (visible: boolean) => void;
};

const PreferencesContext = createContext<Preferences | null>(null);

export function SalesDirectoryPreferences({
  initialColumns,
  initialStatisticsVisible,
  children,
}: {
  initialColumns: SalesOptionalColumn[];
  initialStatisticsVisible: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [optionalColumns, setOptionalColumns] = useState(initialColumns);
  const [statisticsVisible, setStatisticsVisibleState] = useState(
    initialStatisticsVisible,
  );

  const replaceParams = useCallback(
    (
      update: (params: URLSearchParams) => void,
      { resetPage = true }: { resetPage?: boolean } = {},
    ) => {
      const params = new URLSearchParams(searchParams.toString());
      update(params);
      if (resetPage) params.delete("page");
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, {
        scroll: false,
      });
    },
    [pathname, router, searchParams],
  );

  const applyColumns = useCallback(
    (ordered: SalesOptionalColumn[]) => {
      const result = applySalesColumnSelectionToQuery(
        searchParams.toString(),
        optionalColumns,
        ordered,
      );
      if (!result.changed) return false;
      setOptionalColumns(ordered);
      router.replace(result.query ? `${pathname}?${result.query}` : pathname, {
        scroll: false,
      });
      return true;
    },
    [optionalColumns, pathname, router, searchParams],
  );

  const setStatisticsVisible = useCallback(
    (visible: boolean) => {
      setStatisticsVisibleState(visible);
      replaceParams(
        (params) => {
          if (visible) params.delete("stats");
          else params.set("stats", "hidden");
        },
        { resetPage: false },
      );
    },
    [replaceParams],
  );

  const value = useMemo(
    () => ({
      optionalColumns,
      statisticsVisible,
      applyColumns,
      setStatisticsVisible,
    }),
    [
      optionalColumns,
      statisticsVisible,
      applyColumns,
      setStatisticsVisible,
    ],
  );

  return (
    <PreferencesContext.Provider value={value}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function useSalesDirectoryPreferences() {
  const value = useContext(PreferencesContext);
  if (!value) {
    throw new Error("Sales directory preferences require their provider.");
  }
  return value;
}
