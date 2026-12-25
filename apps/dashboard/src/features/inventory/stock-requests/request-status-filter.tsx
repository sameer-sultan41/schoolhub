"use client";

import { useTranslations } from "next-intl";

import { STOCK_REQUEST_STATUS_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { EnumFilter } from "@/features/inventory/shared/enum-filter";
import { enumLabel } from "@/lib/enum-label";
import { STOCK_REQUEST_STATUSES } from "@/services/modules/inventory/stock-requests/stock-requests-constant";

export interface RequestStatusFilterProps {
  value: string;
  onChange: (status: string) => void;
}

/** The status filter both request lists have. */
export function RequestStatusFilter({ value, onChange }: RequestStatusFilterProps) {
  const t = useTranslations("inventory");
  return (
    <EnumFilter
      label={t("stockRequests.filters.status")}
      allLabel={t("stockRequests.filters.allStatuses")}
      value={value}
      values={STOCK_REQUEST_STATUSES}
      labelOf={(status) => enumLabel(t, STOCK_REQUEST_STATUS_LABEL_KEY, status)}
      onChange={onChange}
    />
  );
}
