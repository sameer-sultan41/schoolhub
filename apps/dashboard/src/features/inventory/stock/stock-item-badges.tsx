"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import {
  STOCK_ITEM_STATUS_LABEL_KEY,
  STOCK_ITEM_STATUS_VARIANT,
} from "@/features/inventory/inventory-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { StockItemRecord } from "@/services";
import { isBelowReorder } from "@/services/modules/inventory/stock-items/stock-items-helper";

export function StockItemStatusBadge({ item }: { item: StockItemRecord }) {
  const t = useTranslations("inventory");
  const status = item.status ?? "active";
  return (
    <Badge variant={enumBadge(STOCK_ITEM_STATUS_VARIANT, status, "secondary")} appearance="light">
      {enumLabel(t, STOCK_ITEM_STATUS_LABEL_KEY, status)}
    </Badge>
  );
}

/** "Low stock" on an item at or below its reorder level; nothing on any other. */
export function LowStockBadge({ item }: { item: StockItemRecord }) {
  const t = useTranslations("inventory.stock");
  if (!isBelowReorder(item)) return null;
  return (
    <Badge variant="warning" appearance="light" size="sm">
      {t("lowStock")}
    </Badge>
  );
}
