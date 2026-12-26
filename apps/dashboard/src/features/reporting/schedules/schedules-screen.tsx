"use client";

import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { SchedulesTable } from "./schedules-table";

/** `/reports/schedules`. A schedule starts from a saved report, so there is no Add button here. */
export function SchedulesScreen() {
  const t = useTranslations("reporting.schedules");
  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
      </Toolbar>
      <SchedulesTable />
    </>
  );
}
