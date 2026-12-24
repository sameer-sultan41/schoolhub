"use client";

import { useTranslations } from "next-intl";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

import { FormSelectField } from "@/components/form-select-field";
import { NO_EXPENSE_CATEGORY_OPTION } from "@/services/modules/inventory/inventory-settings/inventory-settings-constant";
import { LookupStandIn } from "./lookup-stand-in";
import { withStoredOption } from "./stored-option";
import { useExpenseCategories } from "./use-expense-categories";

export interface ExpenseCategorySelectProps<TValues extends FieldValues> {
  form: UseFormReturn<TValues>;
  name: Path<TValues>;
  /** The stored category, kept as an option when finance no longer offers it. */
  savedId: string | null;
  disabled?: boolean;
  label: string;
  /** What choosing none means; left out when the choice cannot be cleared. */
  emptyLabel?: string;
  placeholder: string;
  hint?: string;
  /** Said in place of the picker to a viewer who may not read finance's list. */
  noAccess: string;
  /** Said in place of the picker while the school has finance off. */
  financeOff: string;
}

/** A finance expense category, or a sentence saying why there is no picker. */
export function ExpenseCategorySelect<TValues extends FieldValues>({
  form,
  name,
  savedId,
  disabled,
  label,
  emptyLabel,
  placeholder,
  hint,
  noAccess,
  financeOff,
}: ExpenseCategorySelectProps<TValues>) {
  const t = useTranslations("inventory.settings.expenseCategory");
  const { query, isRefused, isFinanceOff } = useExpenseCategories();

  if (isRefused || !query.data) {
    const whyMissing = isRefused ? noAccess : isFinanceOff ? financeOff : undefined;
    return (
      <LookupStandIn label={label} reason={whyMissing} loadError={t("loadError")} query={query} />
    );
  }

  const options = query.data
    .filter((category) => category.is_active !== false || category.id === savedId)
    .map((category) => ({ id: category.id, name: `${category.code} ${category.name}` }));
  return (
    <FormSelectField
      form={form}
      name={name}
      label={label}
      placeholder={placeholder}
      description={hint}
      options={withStoredOption(options, savedId ?? "", t("unavailable"))}
      emptyOption={
        emptyLabel === undefined
          ? undefined
          : { value: NO_EXPENSE_CATEGORY_OPTION, label: emptyLabel }
      }
      disabled={disabled}
    />
  );
}
