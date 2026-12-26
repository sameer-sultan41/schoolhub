"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import {
  STOCK_REQUEST_STATUS_LABEL_KEY,
  STOCK_REQUEST_STATUS_VARIANT,
} from "@/features/inventory/inventory-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { StockRequestStatus } from "@/services";

export function StockRequestStatusBadge({ status }: { status: StockRequestStatus }) {
  const t = useTranslations("inventory");
  return (
    <Badge
      variant={enumBadge(STOCK_REQUEST_STATUS_VARIANT, status, "secondary")}
      appearance="light"
    >
      {enumLabel(t, STOCK_REQUEST_STATUS_LABEL_KEY, status)}
    </Badge>
  );
}
