"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { StockItemFormDialog } from "./stock-item-form-dialog";

/** Title and "New stock item" (`inventory.stock-item.create`). */
export function StockToolbar() {
  const t = useTranslations("inventory.stock");
  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("actions.create")}
      createKey="inventory.stock-item.create"
      renderAddDialog={(onOpenChange) => <StockItemFormDialog onOpenChange={onOpenChange} />}
    />
  );
}
