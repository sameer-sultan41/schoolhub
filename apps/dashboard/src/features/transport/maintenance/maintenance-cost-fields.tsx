"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { Alert } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { EXPENSE_METHOD_LABEL_KEY } from "@/features/fees/shared/expense-labels";
import { resolveErrorMessage } from "@/lib/error-message";
import type { TransportExpenseCategory } from "@/services";
import { EXPENSE_PAYMENT_METHODS } from "@/services/modules/expenses/expenses-constant";
import type { CompleteMaintenanceFormValues } from "@/services/modules/transport/maintenance/maintenance.schema";
import { NO_PICK } from "@/services/shared/transport";

export type MaintenanceCostNotice = "financeOff" | "noCategory";

export interface MaintenanceCostFieldsProps {
  form: UseFormReturn<CompleteMaintenanceFormValues>;
  categories: readonly TransportExpenseCategory[];
  categoriesError: unknown;
  /** Why finance can't take the cost typed; `null` when it can, or there is none. */
  notice: MaintenanceCostNotice | null;
  /** There is a cost, and nothing known stops finance from taking it. */
  asksFinance: boolean;
}

/** What the work cost, and what finance needs to record it. When finance can't take the cost, the
 * form says why. */
export function MaintenanceCostFields({
  form,
  categories,
  categoriesError,
  notice,
  asksFinance,
}: MaintenanceCostFieldsProps) {
  const t = useTranslations("transport.maintenance");
  const tFees = useTranslations("fees");
  const tErrors = useTranslations("errors");

  return (
    <div className="space-y-4">
      <FormTextField
        form={form}
        name="cost"
        inputMode="decimal"
        label={t("cost")}
        description={t("costHint")}
      />
      {notice && (
        <Alert variant={notice === "noCategory" ? "warning" : "info"} appearance="light">
          {t(notice)}
        </Alert>
      )}
      {asksFinance && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormTextField
              form={form}
              name="tax_amount"
              inputMode="decimal"
              label={t("tax")}
              description={t("taxHint")}
            />
            <FormSelectField
              form={form}
              name="payment_method"
              label={t("paymentMethod")}
              placeholder={t("choosePaymentMethod")}
              options={EXPENSE_PAYMENT_METHODS.map((id) => ({
                id,
                name: tFees(EXPENSE_METHOD_LABEL_KEY[id]),
              }))}
            />
          </div>
          <FormSelectField
            form={form}
            name="expense_category_id"
            label={t("category")}
            placeholder={t("category")}
            options={categories.map(({ id, name }) => ({ id, name }))}
            emptyOption={{ value: NO_PICK, label: t("defaultCategory") }}
          />
          {Boolean(categoriesError) && (
            <Alert variant="destructive" appearance="light">
              {resolveErrorMessage(categoriesError, tErrors, t("categoriesLoadError"))}
            </Alert>
          )}
        </>
      )}
    </div>
  );
}
