"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import { SearchInput } from "@/components/search-input";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import {
  SUPPLIER_STATUSES,
  SUPPLIER_TAGS,
} from "@/services/modules/inventory/suppliers/suppliers-constant";
import {
  SUPPLIER_STATUS_LABEL_KEY,
  SUPPLIER_TAG_LABEL_KEY,
} from "@/features/inventory/inventory-labels";

export interface SupplierFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  status: string;
  onStatusChange: (status: string) => void;
  tag: string;
  onTagChange: (tag: string) => void;
}

/** The suppliers list's search box and its status and category filters. */
export function SupplierFilters({
  searchInput,
  onSearchInputChange,
  status,
  onStatusChange,
  tag,
  onTagChange,
}: SupplierFiltersProps) {
  const t = useTranslations("inventory");

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("suppliers.filters.search")}
        placeholder={t("suppliers.filters.searchPlaceholder")}
        clearLabel={t("suppliers.filters.clearSearch")}
      />
      <Select value={status} onValueChange={onStatusChange}>
        <SelectTrigger className="w-full sm:w-40" aria-label={t("suppliers.filters.status")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("suppliers.filters.allStatuses")}</SelectItem>
          {SUPPLIER_STATUSES.map((value) => (
            <SelectItem key={value} value={value}>
              {enumLabel(t, SUPPLIER_STATUS_LABEL_KEY, value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={tag} onValueChange={onTagChange}>
        <SelectTrigger className="w-full sm:w-48" aria-label={t("suppliers.filters.tag")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("suppliers.filters.allTags")}</SelectItem>
          {SUPPLIER_TAGS.map((value) => (
            <SelectItem key={value} value={value}>
              {enumLabel(t, SUPPLIER_TAG_LABEL_KEY, value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
