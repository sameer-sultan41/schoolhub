"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { DRIVER_KEYS } from "@/features/transport/transport-permissions";
import { DriverFormDialog } from "./driver-form-dialog";
import { DriversTable } from "./drivers-table";

/** `/transport/drivers`: the staff who run the routes, and registering one. */
export function DriversSection() {
  const t = useTranslations("transport.drivers");
  return (
    <>
      <SectionToolbar
        title={t("title")}
        description={t("summary")}
        addLabel={t("add")}
        createKey={DRIVER_KEYS.create}
        renderAddDialog={(onOpenChange) => <DriverFormDialog open onOpenChange={onOpenChange} />}
      />
      <Suspense>
        <DriversTable />
      </Suspense>
    </>
  );
}
