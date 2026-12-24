"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { LeavePoliciesTable } from "./leave-policies-table";
import { LeavePolicyFormDialog } from "./leave-policy-form-dialog";

/** `/hr/leave-policies`: the policies' title, Add, and the list. */
export function LeavePoliciesSection() {
  const t = useTranslations("hr");
  return (
    <div className="space-y-5">
      <SectionToolbar
        title={t("leavePolicies.title")}
        description={t("leavePolicies.summary")}
        addLabel={t("leavePolicies.actions.create")}
        createKey="hr.leave-policy.create"
        renderAddDialog={(onOpenChange) => (
          <LeavePolicyFormDialog open onOpenChange={onOpenChange} />
        )}
      />
      <Suspense>
        <LeavePoliciesTable />
      </Suspense>
    </div>
  );
}
