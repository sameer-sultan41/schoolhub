"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import type { LucideIcon } from "lucide-react";

export interface TransportListEmptyProps {
  icon: LucideIcon;
  /** A search or filter is on, so the list may hold rows it hides. */
  isFiltered: boolean;
  title: string;
  description: string;
}

/** An empty list: nothing recorded yet, or nothing matching the search and filters. */
export function TransportListEmpty({
  icon,
  isFiltered,
  title,
  description,
}: TransportListEmptyProps) {
  const t = useTranslations("transport.list");
  return (
    <EmptyState
      icon={icon}
      title={isFiltered ? t("noMatches") : title}
      description={isFiltered ? t("noMatchesDescription") : description}
    />
  );
}
