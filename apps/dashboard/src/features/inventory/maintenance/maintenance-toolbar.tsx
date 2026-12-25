"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { MaintenanceFormDialog } from "./maintenance-form-dialog";

/** Title and "Schedule maintenance" (`inventory.maintenance.create`). */
export function MaintenanceToolbar() {
  const t = useTranslations("inventory.maintenance");
  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("actions.schedule")}
      createKey="inventory.maintenance.create"
      renderAddDialog={(onOpenChange) => <MaintenanceFormDialog onOpenChange={onOpenChange} />}
    />
  );
}
