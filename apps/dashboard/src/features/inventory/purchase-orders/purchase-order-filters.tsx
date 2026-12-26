"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import { useAssetLookups } from "@/features/inventory/assets/use-asset-lookups";
import { PURCHASE_ORDER_STATUS_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import {
  PURCHASE_ORDER_STATUSES,
  type PURCHASE_ORDERS_URL_FILTERS,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";

export type PurchaseOrderFilterValues = Record<keyof typeof PURCHASE_ORDERS_URL_FILTERS, string>;

export interface PurchaseOrderFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  filters: PurchaseOrderFilterValues;
  onChange: (updates: Partial<PurchaseOrderFilterValues>) => void;
  /** False in the approval queue, which holds one status. */
  showStatus: boolean;
}

/** The orders' search box and their status, supplier and campus filters. */
export function PurchaseOrderFilters({
  searchInput,
  onSearchInputChange,
  filters,
  onChange,
  showStatus,
}: PurchaseOrderFiltersProps) {
  const t = useTranslations("inventory");
  const { campuses, suppliers } = useAssetLookups();
  const lookupFilters = [
    {
      key: "supplier",
      lookup: suppliers,
      note: suppliers.isTruncated
        ? t("assets.form.suppliersTruncated", { count: suppliers.options.length })
        : undefined,
    },
    { key: "campus", lookup: campuses, note: undefined },
  ] as const;

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("purchaseOrders.filters.search")}
        placeholder={t("purchaseOrders.filters.searchPlaceholder")}
        clearLabel={t("purchaseOrders.filters.clearSearch")}
      />
      {showStatus && (
        <Select
          value={filters.status}
          onValueChange={(status) => {
            onChange({ status });
          }}
        >
          <SelectTrigger className="w-full sm:w-48" aria-label={t("purchaseOrders.filters.status")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={FILTER_ALL}>{t("purchaseOrders.filters.allStatuses")}</SelectItem>
            {PURCHASE_ORDER_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {enumLabel(t, PURCHASE_ORDER_STATUS_LABEL_KEY, status)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {lookupFilters.map(({ key, lookup, note }) => (
        <LookupGate
          key={key}
          canRead={lookup.canRead}
          noAccess={t(`assets.lookups.${key}.noAccess`)}
          loadError={t(`assets.lookups.${key}.loadError`)}
          query={lookup.query}
          note={note}
        >
          <FilterSelect
            label={t(`assets.filters.${key}`)}
            allLabel={t(`assets.filters.${key}All`)}
            value={filters[key]}
            onChange={(value) => {
              onChange({ [key]: value });
            }}
            options={withStoredOption(lookup.options, filters[key], t("assets.unavailable"))}
          />
        </LookupGate>
      ))}
    </>
  );
}
