"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { AdjustStockDialog } from "./adjust-stock-dialog";

/** "Adjustments" and its Adjust or write off button. */
export function AdjustmentsToolbar() {
  const t = useTranslations("inventory.stockAdjustments");
  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("actions.create")}
      createKey="inventory.stock-movement.adjust"
      renderAddDialog={(onOpenChange) => <AdjustStockDialog onOpenChange={onOpenChange} />}
    />
  );
}
