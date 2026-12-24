"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { ExpenseCategorySelect } from "@/features/inventory/shared/expense-category-select";
import type { InventorySettingsFormValues } from "@/services/modules/inventory/inventory-settings/inventory-settings.schema";

export interface ExpenseCategoryFieldProps {
  form: UseFormReturn<InventorySettingsFormValues>;
  /** The stored category, kept as an option when finance no longer offers it. */
  savedId: string | null;
  disabled: boolean;
}

/** The finance category a cost is recorded under when nothing else names one. The stored value is
 * left as it is while finance's list cannot be read. */
export function ExpenseCategoryField({ form, savedId, disabled }: ExpenseCategoryFieldProps) {
  const t = useTranslations("inventory.settings.expenseCategory");
  return (
    <ExpenseCategorySelect
      form={form}
      name="default_expense_category_id"
      savedId={savedId}
      disabled={disabled}
      label={t("label")}
      emptyLabel={t("none")}
      placeholder={t("none")}
      hint={t("hint")}
      noAccess={t("noAccess")}
      financeOff={t("financeOff")}
    />
  );
}
