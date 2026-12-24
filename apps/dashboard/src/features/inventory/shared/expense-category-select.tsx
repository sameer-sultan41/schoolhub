"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { Button, Skeleton } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { resolveErrorMessage } from "@/lib/error-message";
import { NO_EXPENSE_CATEGORY_OPTION } from "@/services/modules/inventory/inventory-settings/inventory-settings-constant";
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
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { query, isRefused, isFinanceOff } = useExpenseCategories();

  function standIn(content: ReactNode) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium">{label}</p>
        {content}
      </div>
    );
  }
  const note = (text: string) => <p className="text-sm text-muted-foreground">{text}</p>;

  if (isRefused) return standIn(note(noAccess));
  if (query.data) {
    const options = query.data
      .filter((category) => category.is_active !== false || category.id === savedId)
      .map((category) => ({ id: category.id, name: `${category.code} ${category.name}` }));
    if (savedId && !options.some((option) => option.id === savedId)) {
      options.push({ id: savedId, name: t("unavailable") });
    }
    return (
      <FormSelectField
        form={form}
        name={name}
        label={label}
        placeholder={placeholder}
        description={hint}
        options={options}
        emptyOption={
          emptyLabel === undefined
            ? undefined
            : { value: NO_EXPENSE_CATEGORY_OPTION, label: emptyLabel }
        }
        disabled={disabled}
      />
    );
  }
  if (isFinanceOff) return standIn(note(financeOff));
  if (query.isError) {
    return standIn(
      <div className="flex flex-wrap items-center gap-3">
        {note(resolveErrorMessage(query.error, tErrors, t("loadError")))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void query.refetch();
          }}
        >
          {tCommon("retry")}
        </Button>
      </div>,
    );
  }
  return standIn(<Skeleton className="h-9 w-full" />);
}
