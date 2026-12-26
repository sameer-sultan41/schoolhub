"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { StartAuditDialog } from "./start-audit-dialog";

/** "Stock counts" and its Start a count button. */
export function AuditsToolbar() {
  const t = useTranslations("inventory.stockAudits");
  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("actions.start")}
      createKey="inventory.stock-audit.create"
      renderAddDialog={(onOpenChange) => <StartAuditDialog onOpenChange={onOpenChange} />}
    />
  );
}
