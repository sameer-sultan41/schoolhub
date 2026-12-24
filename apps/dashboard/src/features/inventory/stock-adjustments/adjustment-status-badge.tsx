"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import {
  ADJUSTMENT_STATUS_LABEL_KEY,
  ADJUSTMENT_STATUS_VARIANT,
} from "@/features/inventory/inventory-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { StockAdjustmentStatus } from "@/services";

export function AdjustmentStatusBadge({ status }: { status: StockAdjustmentStatus }) {
  const t = useTranslations("inventory");
  return (
    <Badge variant={enumBadge(ADJUSTMENT_STATUS_VARIANT, status, "secondary")} appearance="light">
      {enumLabel(t, ADJUSTMENT_STATUS_LABEL_KEY, status)}
    </Badge>
  );
}
