"use client";

import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { SavedReportsTable } from "./saved-reports-table";

/** `/reports/saved`. A report is saved from its own page, so there is no Add button here. */
export function SavedReportsScreen() {
  const t = useTranslations("reporting.saved");
  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
      </Toolbar>
      <SavedReportsTable />
    </>
  );
}
