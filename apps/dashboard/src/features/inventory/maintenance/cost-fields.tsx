"use client";

import { useTranslations } from "next-intl";
import type { Path, UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { EXPENSE_METHOD_LABEL_KEY } from "@/features/fees/shared/expense-labels";
import { ExpenseCategorySelect } from "@/features/inventory/shared/expense-category-select";
import { enumLabel } from "@/lib/enum-label";
import { EXPENSE_PAYMENT_METHODS } from "@/services/modules/expenses/expenses-constant";
import { NO_MAINTENANCE_REFERENCE_OPTION } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import type { CostFormValues } from "@/services/modules/inventory/asset-maintenance/asset-maintenance.schema";
import { useCostCategory, type DefaultCategory } from "./use-cost-category";

/** What picking no category means. */
const NO_CATEGORY_LABEL_KEY = {
  default: "defaultCategory",
  none: "noCategory",
  unknown: "unknownCategory",
} as const satisfies Record<DefaultCategory, string>;

export interface CostFieldsProps<TValues extends CostFormValues> {
  form: UseFormReturn<TValues>;
  /** The record's own category. */
  savedCategoryId: string | null;
  /** Whether the server takes no category as "keep the record's own", so it cannot be cleared. */
  keepsSavedCategory?: boolean;
  disabled?: boolean;
}

/** What finance is sent for the work: its cost, tax, category and how it was paid. */
export function CostFields<TValues extends CostFormValues>({
  form,
  savedCategoryId,
  keepsSavedCategory = false,
  disabled,
}: CostFieldsProps<TValues>) {
  const t = useTranslations("inventory.maintenance.cost");
  const tFees = useTranslations("fees");
  const { defaultCategory } = useCostCategory();
  const noCategory = t(NO_CATEGORY_LABEL_KEY[defaultCategory]);
  const fallback = savedCategoryId ? "own" : defaultCategory;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <FormTextField
        form={form}
        name={"cost" as Path<TValues>}
        label={t("cost")}
        inputMode="decimal"
        description={t("costHint")}
        disabled={disabled}
      />
      <FormTextField
        form={form}
        name={"tax_amount" as Path<TValues>}
        label={t("tax")}
        inputMode="decimal"
        disabled={disabled}
      />
      <ExpenseCategorySelect
        form={form}
        name={"expense_category_id" as Path<TValues>}
        savedId={savedCategoryId}
        label={t("category")}
        placeholder={noCategory}
        emptyLabel={keepsSavedCategory && savedCategoryId ? undefined : noCategory}
        noAccess={t(`noAccess.${fallback}`)}
        financeOff={t("financeOff")}
        disabled={disabled}
      />
      <FormSelectField
        form={form}
        name={"payment_method" as Path<TValues>}
        label={t("method")}
        placeholder={t("noMethod")}
        options={EXPENSE_PAYMENT_METHODS.map((method) => ({
          id: method,
          name: enumLabel(tFees, EXPENSE_METHOD_LABEL_KEY, method),
        }))}
        emptyOption={{ value: NO_MAINTENANCE_REFERENCE_OPTION, label: t("noMethod") }}
        disabled={disabled}
      />
    </div>
  );
}
