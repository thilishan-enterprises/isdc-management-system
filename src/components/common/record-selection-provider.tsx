"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useEffect,
  type ReactNode,
} from "react";

export const MAX_SELECTED_RECORDS = 5000;

type RecordSelectionContextValue = {
  selectedIds: string[];
  maxSelection: number;
  select: (id: string) => void;
  deselect: (id: string) => void;
  selectMany: (ids: string[]) => void;
  deselectMany: (ids: string[]) => void;
  clearSelection: () => void;
};

const RecordSelectionContext =
  createContext<RecordSelectionContextValue | null>(null);

export function RecordSelectionProvider({
  children,
  storageKey,
}: {
  children: ReactNode;
  storageKey?: string;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [storageReady, setStorageReady] = useState(!storageKey);

  useEffect(() => {
    if (!storageKey) return;
    let parsedIds: string[] = [];
    try {
      const stored = window.localStorage.getItem(storageKey);
      const parsed: unknown = stored ? JSON.parse(stored) : [];
      if (Array.isArray(parsed)) {
        parsedIds = parsed.filter((id): id is string => typeof id === "string").slice(0, MAX_SELECTED_RECORDS);
      }
    } catch {
      try { window.localStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
    }
    let current = true;
    void Promise.resolve().then(() => {
      if (!current) return;
      setSelectedIds(parsedIds);
      setStorageReady(true);
    });
    return () => { current = false; };
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey || !storageReady) return;
    try { window.localStorage.setItem(storageKey, JSON.stringify(selectedIds)); } catch { /* Storage is optional. */ }
  }, [storageKey, storageReady, selectedIds]);

  const select = useCallback((id: string) => {
    setSelectedIds((previous) => {
      if (previous.includes(id)) return previous;
      if (previous.length >= MAX_SELECTED_RECORDS) {
        return previous;
      }

      return [...previous, id];
    });
  }, []);

  const deselect = useCallback((id: string) => {
    setSelectedIds((previous) => previous.filter((value) => value !== id));
  }, []);

  const selectMany = useCallback((ids: string[]) => {
    setSelectedIds((previous) => {
      const existing = new Set(previous);
      const additions: string[] = [];

      for (const id of ids) {
        if (existing.has(id)) continue;

        if (previous.length + additions.length >= MAX_SELECTED_RECORDS) {
          break;
        }

        existing.add(id);
        additions.push(id);
      }

      if (additions.length === 0) return previous;

      return [...previous, ...additions];
    });
  }, []);

  const deselectMany = useCallback((ids: string[]) => {
    const removeSet = new Set(ids);

    setSelectedIds((previous) => previous.filter((id) => !removeSet.has(id)));
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds([]);
  }, []);

  const value = useMemo<RecordSelectionContextValue>(
    () => ({
      selectedIds,
      maxSelection: MAX_SELECTED_RECORDS,
      select,
      deselect,
      selectMany,
      deselectMany,
      clearSelection,
    }),
    [selectedIds, select, deselect, selectMany, deselectMany, clearSelection],
  );

  return (
    <RecordSelectionContext.Provider value={value}>
      {children}
    </RecordSelectionContext.Provider>
  );
}

/**
 * Optional hook for shared components.
 *
 * Returns null when the component is outside
 * the record selection provider.
 */
export function useOptionalRecordSelection() {
  return useContext(RecordSelectionContext);
}

/**
 * Strict hook for components that require the shared provider.
 */
export function useRecordSelection() {
  const context = useContext(RecordSelectionContext);

  if (!context) {
    throw new Error(
      "useRecordSelection must be used within RecordSelectionProvider.",
    );
  }

  return context;
}
