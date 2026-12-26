"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import {
  Checkbox,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import { useCampusLookup, useCategoryLookup } from "@/features/inventory/assets/use-asset-lookups";
import { STOCK_ITEM_STATUS_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import {
  BELOW_REORDER_ON,
  STOCK_ITEM_STATUSES,
  type STOCK_ITEMS_URL_FILTERS,
} from "@/services/modules/inventory/stock-items/stock-items-constant";

export type StockFilterValues = Record<keyof typeof STOCK_ITEMS_URL_FILTERS, string>;

export interface StockFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  filters: StockFilterValues;
  onChange: (updates: Partial<StockFilterValues>) => void;
}

/** The stock list's search box and filters. */
export function StockFilters({
  searchInput,
  onSearchInputChange,
  filters,
  onChange,
}: StockFiltersProps) {
  const t = useTranslations("inventory");
  const categories = useCategoryLookup();
  const campuses = useCampusLookup();
  const lowStockId = useId();
  const lookupFilters = [
    {
      key: "category",
      lookup: categories,
      note: categories.isTruncated
        ? t("assets.form.categoriesTruncated", { count: categories.options.length })
        : undefined,
    },
    { key: "campus", lookup: campuses, note: undefined },
  ] as const;

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("stock.filters.search")}
        placeholder={t("stock.filters.searchPlaceholder")}
        clearLabel={t("stock.filters.clearSearch")}
      />
      <Select
        value={filters.status}
        onValueChange={(status) => {
          onChange({ status });
        }}
      >
        <SelectTrigger className="w-full sm:w-40" aria-label={t("stock.filters.status")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("stock.filters.allStatuses")}</SelectItem>
          {STOCK_ITEM_STATUSES.map((status) => (
            <SelectItem key={status} value={status}>
              {enumLabel(t, STOCK_ITEM_STATUS_LABEL_KEY, status)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
            label={t(`stock.filters.${key}`)}
            allLabel={t(`stock.filters.${key}All`)}
            value={filters[key]}
            onChange={(value) => {
              onChange({ [key]: value });
            }}
            options={withStoredOption(lookup.options, filters[key], t("assets.unavailable"))}
          />
        </LookupGate>
      ))}
      <div className="flex items-center gap-2">
        <Checkbox
          id={lowStockId}
          checked={filters.below_reorder === BELOW_REORDER_ON}
          onCheckedChange={(checked) => {
            onChange({ below_reorder: checked === true ? BELOW_REORDER_ON : "" });
          }}
        />
        <Label htmlFor={lowStockId} className="font-normal">
          {t("stock.filters.lowStock")}
        </Label>
      </div>
    </>
  );
}
