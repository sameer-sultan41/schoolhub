"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { VEHICLE_KEYS } from "@/features/transport/transport-permissions";
import { VehicleFormDialog } from "./vehicle-form-dialog";
import { VehiclesTable } from "./vehicles-table";

/** `/transport/vehicles`: the fleet, and adding to it. The table reads the URL, so it sits in a
 * Suspense boundary. */
export function VehiclesSection() {
  const t = useTranslations("transport.vehicles");
  return (
    <>
      <SectionToolbar
        title={t("title")}
        description={t("summary")}
        addLabel={t("add")}
        createKey={VEHICLE_KEYS.create}
        renderAddDialog={(onOpenChange) => <VehicleFormDialog open onOpenChange={onOpenChange} />}
      />
      <Suspense>
        <VehiclesTable />
      </Suspense>
    </>
  );
}
