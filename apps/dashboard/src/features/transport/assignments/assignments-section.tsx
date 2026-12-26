"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { ASSIGNMENT_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { ApprovalQueue } from "./approval-queue";
import { AssignRideDialog } from "./assign-ride-dialog";
import { AssignmentsTable } from "./assignments-table";
import { BulkAssignButton } from "./bulk-assign-button";

/** `/transport/assignments`: who rides on which route, putting a student on one, and
 * deciding the requests. */
export function AssignmentsSection() {
  const t = useTranslations("transport");
  const { data: currentUser } = useCurrentUser();
  return (
    <>
      <SectionToolbar
        title={t("assignments.title")}
        description={t("assignments.summary")}
        addLabel={t("ride.add")}
        createKey={ASSIGNMENT_KEYS.assign}
        renderAddDialog={(onOpenChange) => <AssignRideDialog open onOpenChange={onOpenChange} />}
        extraActions={<BulkAssignButton />}
      />
      {hasPermission(currentUser, ASSIGNMENT_KEYS.approve) && <ApprovalQueue />}
      <Suspense>
        <AssignmentsTable />
      </Suspense>
    </>
  );
}
