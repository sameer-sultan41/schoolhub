"use client";

import { useLocale, useTranslations } from "next-intl";

import { useCampusLookup, useCategoryLookup } from "@/features/inventory/assets/use-asset-lookups";
import { Fact, FactCard } from "@/features/inventory/shared/fact";
import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { formatMoney } from "@/lib/format-decimal";
import type { StockItemRecord } from "@/services";

/** What the item is and where it is kept, and how much of it there is at what average cost. */
export function StockItemFacts({ item }: { item: StockItemRecord }) {
  const t = useTranslations("inventory.stock");
  const locale = useLocale();
  const categories = useCategoryLookup();
  const campuses = useCampusLookup();
  const quantity = useQuantity();

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <FactCard title={t("facts.balance")}>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
          <Fact label={t("columns.quantity")} value={quantity(item.current_quantity, item.unit)} />
          <Fact
            label={t("columns.reorderLevel")}
            value={quantity(item.reorder_level ?? "0", item.unit)}
          />
          <Fact
            label={t("columns.averageCost")}
            value={item.unit_cost === null ? null : formatMoney(locale, item.unit_cost)}
          />
        </dl>
      </FactCard>
      <FactCard title={t("facts.title")}>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
          <Fact label={t("columns.category")} value={categories.nameOf(item.asset_category_id)} />
          <Fact label={t("columns.campus")} value={campuses.nameOf(item.campus_id)} />
          <Fact label={t("columns.storageLocation")} value={item.storage_location} />
        </dl>
      </FactCard>
    </div>
  );
}
