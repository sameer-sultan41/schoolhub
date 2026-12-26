"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { EXPENSE_STATUS_BADGE } from "@/features/fees/shared/expense-labels";
import { MAINTENANCE_EXPENSE_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { ExpenseStatus } from "@/services";

export function ExpenseStatusBadge({ status }: { status: ExpenseStatus }) {
  const t = useTranslations("inventory");
  return (
    <Badge variant={enumBadge(EXPENSE_STATUS_BADGE, status, "secondary")} appearance="light">
      {enumLabel(t, MAINTENANCE_EXPENSE_LABEL_KEY, status)}
    </Badge>
  );
}
