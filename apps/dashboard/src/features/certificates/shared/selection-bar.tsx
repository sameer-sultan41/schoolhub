"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { CERTIFICATE_BULK_MAX } from "@/services/modules/certificate-documents/certificate-documents-constant";

export interface SelectionBarProps {
  count: number;
  icon: ReactNode;
  actionLabel: string;
  onAction: () => void;
}

/** How many documents are ticked, how many may be, and what to do with them. */
export function SelectionBar({ count, icon, actionLabel, onAction }: SelectionBarProps) {
  const t = useTranslations("certificates.documents.list");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground" role="status">
        {t("selected", { count, max: CERTIFICATE_BULK_MAX })}
      </span>
      <Button size="sm" onClick={onAction}>
        {icon}
        {actionLabel}
      </Button>
    </div>
  );
}
