"use client";

import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";

/** The keepers' and approvers' title: a request is made from "My requests". */
export function RequestsToolbar() {
  const t = useTranslations("inventory.stockRequests");
  return (
    <Toolbar>
      <ToolbarHeading title={t("title")} description={t("summary")} />
    </Toolbar>
  );
}
