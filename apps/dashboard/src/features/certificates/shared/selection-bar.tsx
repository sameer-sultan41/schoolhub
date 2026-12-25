"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { CERTIFICATE_BULK_MAX } from "@/services/modules/certificate-documents/certificate-documents-constant";

export interface SelectionAction {
  label: string;
  icon: ReactNode;
  onAction: () => void;
}

export interface SelectionBarProps {
  count: number;
  actions: readonly SelectionAction[];
}

/** How many documents are ticked, how many may be, and what to do with them. */
export function SelectionBar({ count, actions }: SelectionBarProps) {
  const t = useTranslations("certificates.documents.list");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground" role="status">
        {t("selected", { count, max: CERTIFICATE_BULK_MAX })}
      </span>
      {actions.map(({ label, icon, onAction }) => (
        <Button key={label} size="sm" onClick={onAction}>
          {icon}
          {label}
        </Button>
      ))}
    </div>
  );
}
