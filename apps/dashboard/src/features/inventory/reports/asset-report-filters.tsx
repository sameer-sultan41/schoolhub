"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { FilterSelect } from "@/components/filter-select";
import { StaffPicker, type PickedStaff } from "@/features/inventory/assets/staff-picker";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { ASSET_STATUS_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { useCurrentUser } from "@/hooks/use-current-user";
import { enumLabel } from "@/lib/enum-label";
import { hasPermission } from "@/lib/permissions";
import type { InventoryReportFormValues } from "@/services";
import { ASSET_STATUSES } from "@/services/modules/inventory/assets/assets-constant";
import type { useReportLookups } from "./use-report-lookups";

export interface AssetReportFiltersProps {
  values: InventoryReportFormValues;
  category: ReturnType<typeof useReportLookups>["category"];
  onChange: (updates: Partial<InventoryReportFormValues>) => void;
}

/** The asset register's own filters: category, status and the staff member who holds it. */
export function AssetReportFilters({ values, category, onChange }: AssetReportFiltersProps) {
  const t = useTranslations("inventory");
  const { data: user } = useCurrentUser();
  const [picked, setPicked] = useState<PickedStaff | null>(null);
  // A shared link carries only the id, so the name is known once picked here.
  const staff: PickedStaff | null = values.staff
    ? {
        id: values.staff,
        name: picked?.id === values.staff ? picked.name : t("assets.filters.chosenStaff"),
      }
    : null;

  return (
    <>
      <LookupGate
        canRead={category.canRead}
        noAccess={t("assets.lookups.category.noAccess")}
        loadError={t("assets.lookups.category.loadError")}
        query={category.query}
        note={
          category.isTruncated
            ? t("assets.form.categoriesTruncated", { count: category.options.length })
            : undefined
        }
      >
        <FilterSelect
          label={t("assets.filters.category")}
          allLabel={t("assets.filters.categoryAll")}
          value={values.category}
          options={withStoredOption(category.options, values.category, t("assets.unavailable"))}
          onChange={(next) => {
            onChange({ category: next });
          }}
        />
      </LookupGate>
      <FilterSelect
        label={t("assets.filters.status")}
        allLabel={t("assets.filters.allStatuses")}
        value={values.status}
        options={ASSET_STATUSES.map((status) => ({
          id: status,
          name: enumLabel(t, ASSET_STATUS_LABEL_KEY, status),
        }))}
        onChange={(status) => {
          onChange({ status });
        }}
      />
      {user && !hasPermission(user, "staff.staff.view") ? (
        <p className="w-full text-sm text-muted-foreground sm:w-40">
          {t("assets.lookups.staff.noAccess")}
        </p>
      ) : (
        <div className="w-full sm:w-48">
          <StaffPicker
            value={staff}
            onChange={(next) => {
              setPicked(next);
              onChange({ staff: next?.id ?? "" });
            }}
            triggerLabel={t("assets.filters.staff")}
            includeLeft
          />
        </div>
      )}
    </>
  );
}
