"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { MAINTENANCE_KEYS } from "@/features/transport/transport-permissions";
import { MaintenanceFormDialog } from "./maintenance-form-dialog";
import { MaintenanceTable } from "./maintenance-table";

/** `/transport/maintenance`: the work planned and done on each vehicle. The table reads the URL, so
 * it sits in a Suspense boundary. */
export function MaintenanceSection() {
  const t = useTranslations("transport.maintenance");
  return (
    <>
      <SectionToolbar
        title={t("title")}
        description={t("summary")}
        addLabel={t("add")}
        createKey={MAINTENANCE_KEYS.create}
        renderAddDialog={(onOpenChange) => (
          <MaintenanceFormDialog open onOpenChange={onOpenChange} />
        )}
      />
      <Suspense>
        <MaintenanceTable />
      </Suspense>
    </>
  );
}
