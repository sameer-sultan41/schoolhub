"use client";

import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";

/** The Approvals page's title and summary. */
export function ApprovalsToolbar() {
  const t = useTranslations("hr");

  return (
    <Toolbar>
      <ToolbarHeading title={t("approvals.title")} description={t("approvals.summary")} />
    </Toolbar>
  );
}
