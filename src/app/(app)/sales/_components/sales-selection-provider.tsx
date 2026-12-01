"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  addSalesSelection,
  MAX_SELECTED_SALES,
  removeSalesSelection,
} from "../_lib/sales-selection";

export { MAX_SELECTED_SALES } from "../_lib/sales-selection";

type SalesSelection = {
  selectedIds: string[];
  select: (id: string) => void;
  deselect: (id: string) => void;
  selectMany: (ids: string[]) => void;
  deselectMany: (ids: string[]) => void;
  clearSelection: () => void;
};

const SalesSelectionContext = createContext<SalesSelection | null>(null);

export function SalesSelectionProvider({ children }: { children: ReactNode }) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const select = useCallback((id: string) => {
    setSelectedIds((current) =>
      current.includes(id) || current.length >= MAX_SELECTED_SALES
        ? current
        : [...current, id],
    );
  }, []);
  const deselect = useCallback((id: string) => {
    setSelectedIds((current) => current.filter((value) => value !== id));
  }, []);
  const selectMany = useCallback((ids: string[]) => {
    setSelectedIds((current) => addSalesSelection(current, ids));
  }, []);
  const deselectMany = useCallback((ids: string[]) => {
    setSelectedIds((current) => removeSalesSelection(current, ids));
  }, []);
  const clearSelection = useCallback(() => setSelectedIds([]), []);
  const value = useMemo(
    () => ({ selectedIds, select, deselect, selectMany, deselectMany, clearSelection }),
    [selectedIds, select, deselect, selectMany, deselectMany, clearSelection],
  );
  return (
    <SalesSelectionContext.Provider value={value}>
      {children}
    </SalesSelectionContext.Provider>
  );
}

export function useOptionalSalesSelection() {
  return useContext(SalesSelectionContext);
}
