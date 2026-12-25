"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { StockAuditStatus } from "@/services";
import { STOCK_AUDIT_STATUS_LABEL_KEY, STOCK_AUDIT_STATUS_VARIANT } from "./stock-audit-labels";

/** Whether an audit is open or closed, as a theme-token badge. */
export function StockAuditStatusBadge({ status }: { status: StockAuditStatus }) {
  const t = useTranslations("library");
  return (
    <Badge variant={enumBadge(STOCK_AUDIT_STATUS_VARIANT, status, "secondary")} appearance="light">
      {enumLabel(t, STOCK_AUDIT_STATUS_LABEL_KEY, status)}
    </Badge>
  );
}
