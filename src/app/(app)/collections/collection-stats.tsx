"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { PageStats, PageStatsToolbarToggle } from "@/components/common/page-stats";

const VisibilityContext = createContext<{ visible: boolean; setVisible: (visible: boolean) => void }>({
  visible: true,
  setVisible: () => {},
});

export function CollectionStatsProvider({ children, initialVisible = true }: { children: ReactNode; initialVisible?: boolean }) {
  const [visible, setVisible] = useState(initialVisible);
  return <VisibilityContext.Provider value={{ visible, setVisible }}>{children}</VisibilityContext.Provider>;
}

export function CollectionStats({ children }: { children: ReactNode }) {
  const { visible } = useContext(VisibilityContext);
  return <PageStats visible={visible} showToggle={false}>{children}</PageStats>;
}

export function CollectionStatsToggle() {
  const { visible, setVisible } = useContext(VisibilityContext);
  return (
    <PageStatsToolbarToggle
      visible={visible}
      onVisibleChange={setVisible}
      size="icon-lg"
    />
  );
}
