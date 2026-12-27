"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { DESIGNATION_KEYS } from "@/features/school/school-permissions";
import { SectionToolbar } from "@/components/section-toolbar";
import { DesignationFormDialog } from "./designation-form-dialog";
import { DesignationsTable } from "./designations-table";

/** The Designations section as one unit (title, Add, the list and its dialogs). */
export function DesignationsSection() {
  const t = useTranslations("school");
  return (
    <div className="space-y-5">
      <SectionToolbar
        title={t("designations.title")}
        description={t("designations.summary")}
        addLabel={t("designations.actions.create")}
        createKey={DESIGNATION_KEYS.create}
        renderAddDialog={(onOpenChange) => (
          <DesignationFormDialog open onOpenChange={onOpenChange} />
        )}
      />
      <Suspense>
        <DesignationsTable />
      </Suspense>
    </div>
  );
}
