"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { Button, Skeleton } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { useCurrentUser } from "@/hooks/use-current-user";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { ApiError } from "@/services";
import { NO_EXPENSE_CATEGORY_OPTION } from "@/services/modules/inventory/inventory-settings/inventory-settings-constant";
import type { InventorySettingsFormValues } from "@/services/modules/inventory/inventory-settings/inventory-settings.schema";
import { useExpenseCategoryOptions } from "@/features/fees/shared/use-fee-options";

export interface ExpenseCategoryFieldProps {
  form: UseFormReturn<InventorySettingsFormValues>;
  /** The stored category, kept as an option when finance no longer offers it. */
  savedId: string | null;
  disabled: boolean;
}

/**
 * The finance category a cost is recorded under when nothing else names one. Finance's list needs
 * `fees.expense.view` and the finance module: without either, a sentence stands in for the picker
 * and the stored value is left as it is.
 */
export function ExpenseCategoryField({ form, savedId, disabled }: ExpenseCategoryFieldProps) {
  const t = useTranslations("inventory.settings.expenseCategory");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const canRead = hasPermission(user, "fees.expense.view");
  const categories = useExpenseCategoryOptions({ enabled: canRead });

  function standIn(content: ReactNode) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium">{t("label")}</p>
        {content}
      </div>
    );
  }
  const note = (text: string) => <p className="text-sm text-muted-foreground">{text}</p>;

  if (user && !canRead) return standIn(note(t("noAccess")));
  if (categories.data) {
    const options = categories.data
      .filter((category) => category.is_active !== false || category.id === savedId)
      .map((category) => ({ id: category.id, name: `${category.code} ${category.name}` }));
    if (savedId && !options.some((option) => option.id === savedId)) {
      options.push({ id: savedId, name: t("unavailable") });
    }
    return (
      <FormSelectField
        form={form}
        name="default_expense_category_id"
        label={t("label")}
        placeholder={t("none")}
        description={t("hint")}
        options={options}
        emptyOption={{ value: NO_EXPENSE_CATEGORY_OPTION, label: t("none") }}
        disabled={disabled}
      />
    );
  }
  if (categories.isError) {
    const { error } = categories;
    if (error instanceof ApiError && error.code === "module_disabled") {
      return standIn(note(t("financeOff")));
    }
    return standIn(
      <div className="flex flex-wrap items-center gap-3">
        {note(resolveErrorMessage(error, tErrors, t("loadError")))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void categories.refetch();
          }}
        >
          {tCommon("retry")}
        </Button>
      </div>,
    );
  }
  return standIn(<Skeleton className="h-9 w-full" />);
}
