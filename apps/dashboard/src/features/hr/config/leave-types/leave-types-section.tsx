"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { LeaveTypeFormDialog } from "./leave-type-form-dialog";
import { LeaveTypesTable } from "./leave-types-table";

/** `/hr/leave-types`: the catalogue's title, Add, and the list. */
export function LeaveTypesSection() {
  const t = useTranslations("hr");
  return (
    <div className="space-y-5">
      <SectionToolbar
        title={t("leaveTypes.title")}
        description={t("leaveTypes.summary")}
        addLabel={t("leaveTypes.actions.create")}
        createKey="hr.leave-type.create"
        renderAddDialog={(onOpenChange) => <LeaveTypeFormDialog open onOpenChange={onOpenChange} />}
      />
      <Suspense>
        <LeaveTypesTable />
      </Suspense>
    </div>
  );
}
