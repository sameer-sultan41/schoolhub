"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import {
  STOCK_AUDIT_STATUS_LABEL_KEY,
  STOCK_AUDIT_STATUS_VARIANT,
} from "@/features/inventory/inventory-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { InventoryStockAuditStatus } from "@/services";

export function StockAuditStatusBadge({ status }: { status: InventoryStockAuditStatus }) {
  const t = useTranslations("inventory");
  return (
    <Badge variant={enumBadge(STOCK_AUDIT_STATUS_VARIANT, status, "secondary")} appearance="light">
      {enumLabel(t, STOCK_AUDIT_STATUS_LABEL_KEY, status)}
    </Badge>
  );
}
