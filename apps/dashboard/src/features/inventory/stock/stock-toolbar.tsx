"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { StockImportButton } from "./stock-import-button";
import { StockItemFormDialog } from "./stock-item-form-dialog";

/** Title, Import (`inventory.stock-item.import`) and "New stock item" (`….create`). */
export function StockToolbar() {
  const t = useTranslations("inventory.stock");
  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("actions.create")}
      createKey="inventory.stock-item.create"
      extraActions={<StockImportButton />}
      renderAddDialog={(onOpenChange) => <StockItemFormDialog onOpenChange={onOpenChange} />}
    />
  );
}
