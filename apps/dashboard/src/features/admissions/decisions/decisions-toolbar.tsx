"use client";

import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";

/** The decision queue's title. */
export function DecisionsToolbar() {
  const t = useTranslations("admissions.decisions");
  return (
    <Toolbar>
      <ToolbarHeading title={t("title")} description={t("summary")} />
    </Toolbar>
  );
}
