"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { ASSIGNMENT_KEYS } from "@/features/transport/transport-permissions";
import { AssignRideDialog } from "./assign-ride-dialog";
import { AssignmentsTable } from "./assignments-table";

/** `/transport/assignments`: who rides on which route, and putting a student on one. */
export function AssignmentsSection() {
  const t = useTranslations("transport");
  return (
    <>
      <SectionToolbar
        title={t("assignments.title")}
        description={t("assignments.summary")}
        addLabel={t("ride.add")}
        createKey={ASSIGNMENT_KEYS.assign}
        renderAddDialog={(onOpenChange) => <AssignRideDialog open onOpenChange={onOpenChange} />}
      />
      <Suspense>
        <AssignmentsTable />
      </Suspense>
    </>
  );
}
