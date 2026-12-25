"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Input } from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import {
  MAINTENANCE_STATUS_LABEL_KEY,
  MAINTENANCE_TYPE_LABEL_KEY,
} from "@/features/inventory/inventory-labels";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { useAllSuppliers } from "@/features/inventory/suppliers/use-all-suppliers";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { hasPermission } from "@/lib/permissions";
import {
  MAINTENANCE_STATUSES,
  MAINTENANCE_TYPES,
  type MAINTENANCE_URL_FILTERS,
} from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import { AssetPicker, type PickedAsset } from "./asset-picker";

export type MaintenanceFilterValues = Record<keyof typeof MAINTENANCE_URL_FILTERS, string>;

export interface MaintenanceFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  filters: MaintenanceFilterValues;
  onChange: (updates: Partial<MaintenanceFilterValues>) => void;
  /** The filtered asset's tag and name, from its rows; a shared link has only the id. */
  assetLabel?: string;
}

/** The list's search box and filters: the ones the API has. */
export function MaintenanceFilters({
  searchInput,
  onSearchInputChange,
  filters,
  onChange,
  assetLabel,
}: MaintenanceFiltersProps) {
  const t = useTranslations("inventory");
  const { data: user } = useCurrentUser();
  const [pickedAsset, setPickedAsset] = useState<PickedAsset | null>(null);
  const canReadCampuses = hasPermission(user, "school.campus.view");
  const canReadSuppliers = hasPermission(user, "inventory.supplier.view");
  const campuses = useCampuses({ enabled: canReadCampuses });
  const suppliers = useAllSuppliers({ enabled: canReadSuppliers });
  const unavailable = t("assets.unavailable");

  const asset: PickedAsset | null = filters.asset
    ? {
        id: filters.asset,
        label:
          pickedAsset?.id === filters.asset
            ? pickedAsset.label
            : (assetLabel ?? t("maintenance.filters.chosenAsset")),
      }
    : null;

  const lookups = [
    {
      key: "campus",
      canRead: canReadCampuses,
      query: campuses,
      options: campuses.data ?? [],
      note: undefined,
    },
    {
      key: "supplier",
      canRead: canReadSuppliers,
      query: suppliers,
      options: suppliers.data?.items ?? [],
      note: suppliers.data?.isTruncated
        ? t("assets.form.suppliersTruncated", { count: suppliers.data.items.length })
        : undefined,
    },
  ] as const;

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("maintenance.filters.search")}
        placeholder={t("maintenance.filters.searchPlaceholder")}
        clearLabel={t("assets.filters.clearSearch")}
      />
      <FilterSelect
        label={t("maintenance.filters.status")}
        allLabel={t("maintenance.filters.allStatuses")}
        value={filters.status === FILTER_ALL ? "" : filters.status}
        onChange={(status) => {
          onChange({ status: status || FILTER_ALL });
        }}
        options={MAINTENANCE_STATUSES.map((status) => ({
          id: status,
          name: enumLabel(t, MAINTENANCE_STATUS_LABEL_KEY, status),
        }))}
      />
      <FilterSelect
        label={t("maintenance.filters.type")}
        allLabel={t("maintenance.filters.allTypes")}
        value={filters.type === FILTER_ALL ? "" : filters.type}
        onChange={(type) => {
          onChange({ type: type || FILTER_ALL });
        }}
        options={MAINTENANCE_TYPES.map((type) => ({
          id: type,
          name: enumLabel(t, MAINTENANCE_TYPE_LABEL_KEY, type),
        }))}
      />
      {lookups.map(({ key, canRead, query, options, note }) => (
        <LookupGate
          key={key}
          canRead={canRead}
          noAccess={t(`assets.lookups.${key}.noAccess`)}
          loadError={t(`assets.lookups.${key}.loadError`)}
          query={query}
          note={note}
        >
          <FilterSelect
            label={t(`assets.filters.${key}`)}
            allLabel={t(`assets.filters.${key}All`)}
            value={filters[key]}
            onChange={(value) => {
              onChange({ [key]: value });
            }}
            options={withStoredOption(options, filters[key], unavailable)}
          />
        </LookupGate>
      ))}
      <label className="flex flex-wrap items-center gap-2 text-sm">
        {t("maintenance.filters.dueBefore")}
        <Input
          type="date"
          className="w-40"
          value={filters.due_before}
          onChange={(event) => {
            onChange({ due_before: event.target.value });
          }}
        />
      </label>
      {user && !hasPermission(user, "inventory.asset.view") ? (
        <p className="w-full text-sm text-muted-foreground sm:w-40">
          {t("maintenance.assetPicker.noAccess")}
        </p>
      ) : (
        <div className="w-full sm:w-48">
          <AssetPicker
            value={asset}
            onChange={(next) => {
              setPickedAsset(next);
              onChange({ asset: next?.id ?? "" });
            }}
            triggerLabel={t("maintenance.filters.asset")}
            includeGone
          />
        </div>
      )}
    </>
  );
}
