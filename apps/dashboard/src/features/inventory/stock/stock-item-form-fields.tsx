"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { useCampusLookup, useCategoryLookup } from "@/features/inventory/assets/use-asset-lookups";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { useCampuses } from "@/hooks/use-reference-data";
import type { StockItemRecord } from "@/services";
import {
  NO_STOCK_CATEGORY_OPTION,
  STOCK_ITEM_LOCATION_MAX,
  STOCK_ITEM_NAME_MAX,
  STOCK_ITEM_SKU_MAX,
  STOCK_ITEM_UNIT_MAX,
} from "@/services/modules/inventory/stock-items/stock-items-constant";
import type { StockItemFormValues } from "@/services/modules/inventory/stock-items/stock-items.schema";

export interface StockItemFormFieldsProps {
  form: UseFormReturn<StockItemFormValues>;
  record?: StockItemRecord;
}

/** The stock item form's fields. The balance and the average cost are not here: only movements
 * change them, and a new item's opening stock is its first movement. */
export function StockItemFormFields({ form, record }: StockItemFormFieldsProps) {
  const t = useTranslations("inventory");
  const categories = useCategoryLookup();
  const campuses = useCampusLookup();
  // The API refuses a closed campus, so only the live ones are offered.
  const activeCampuses = useCampuses({ isActive: true, enabled: campuses.canRead });
  const none = { value: NO_STOCK_CATEGORY_OPTION, label: t("stock.form.none") };

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <FormTextField
        form={form}
        name="name"
        label={t("stock.form.name")}
        maxLength={STOCK_ITEM_NAME_MAX}
      />
      <FormTextField
        form={form}
        name="sku"
        label={t("stock.form.sku")}
        maxLength={STOCK_ITEM_SKU_MAX}
        description={t("stock.form.skuHint")}
      />
      <LookupGate
        label={t("stock.form.category")}
        canRead={categories.canRead}
        noAccess={t("assets.lookups.category.noAccess")}
        loadError={t("assets.lookups.category.loadError")}
        query={categories.query}
      >
        <FormSelectField
          form={form}
          name="asset_category_id"
          label={t("stock.form.category")}
          placeholder={none.label}
          options={withStoredOption(
            categories.options,
            record?.asset_category_id ?? "",
            t("assets.unavailable"),
          )}
          emptyOption={none}
          description={
            categories.isTruncated
              ? t("assets.form.categoriesTruncated", { count: categories.options.length })
              : undefined
          }
        />
      </LookupGate>
      <FormTextField
        form={form}
        name="unit"
        label={t("stock.form.unit")}
        maxLength={STOCK_ITEM_UNIT_MAX}
        description={t(record ? "stock.form.unitFixedHint" : "stock.form.unitHint")}
      />
      <LookupGate
        label={t("stock.form.campus")}
        canRead={campuses.canRead}
        noAccess={t("assets.lookups.campus.noAccess")}
        loadError={t("assets.lookups.campus.loadError")}
        query={activeCampuses}
      >
        <FormSelectField
          form={form}
          name="campus_id"
          label={t("stock.form.campus")}
          placeholder={t("stock.form.chooseCampus")}
          options={withStoredOption(
            activeCampuses.data ?? [],
            record?.campus_id ?? "",
            campuses.nameOf(record?.campus_id),
          )}
          disabled={record !== undefined}
          description={record ? t("stock.form.campusFixed") : undefined}
        />
      </LookupGate>
      <FormTextField
        form={form}
        name="storage_location"
        label={t("stock.form.storageLocation")}
        maxLength={STOCK_ITEM_LOCATION_MAX}
      />
      <FormTextField
        form={form}
        name="reorder_level"
        label={t("stock.form.reorderLevel")}
        inputMode="decimal"
        description={t("stock.form.reorderHint")}
      />
      {!record && (
        <>
          <FormTextField
            form={form}
            name="opening_quantity"
            label={t("stock.form.openingQuantity")}
            inputMode="decimal"
            description={t("stock.form.openingHint")}
          />
          <FormTextField
            form={form}
            name="opening_unit_cost"
            label={t("stock.form.openingUnitCost")}
            inputMode="decimal"
          />
        </>
      )}
    </div>
  );
}
