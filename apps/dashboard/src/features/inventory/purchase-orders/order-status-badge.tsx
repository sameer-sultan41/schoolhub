"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import {
  PURCHASE_ORDER_STATUS_LABEL_KEY,
  PURCHASE_ORDER_STATUS_VARIANT,
} from "@/features/inventory/inventory-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { PurchaseOrderStatus } from "@/services";

export function OrderStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  const t = useTranslations("inventory");
  return (
    <Badge
      variant={enumBadge(PURCHASE_ORDER_STATUS_VARIANT, status, "secondary")}
      appearance="light"
    >
      {enumLabel(t, PURCHASE_ORDER_STATUS_LABEL_KEY, status)}
    </Badge>
  );
}
