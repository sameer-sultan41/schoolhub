"use client";

import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";

/** The applications list's title. Applications are started by converting a lead or an
 * enquiry, so the list has no create button. */
export function ApplicationsToolbar() {
  const t = useTranslations("admissions.applications");
  return (
    <Toolbar>
      <ToolbarHeading title={t("title")} description={t("summary")} />
    </Toolbar>
  );
}
