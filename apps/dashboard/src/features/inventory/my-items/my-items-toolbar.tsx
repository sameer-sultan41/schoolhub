"use client";

import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";

export function MyItemsToolbar() {
  const t = useTranslations("inventory.myItems");
  return (
    <Toolbar>
      <ToolbarHeading title={t("title")} description={t("summary")} />
    </Toolbar>
  );
}
