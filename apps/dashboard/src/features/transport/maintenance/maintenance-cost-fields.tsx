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
import { hasCost } from "@/services/modules/transport/maintenance/maintenance-helper";
import type { CompleteMaintenanceFormValues } from "@/services/modules/transport/maintenance/maintenance.schema";
import { NO_PICK } from "@/services/shared/transport";

export interface MaintenanceCostFieldsProps {
  form: UseFormReturn<CompleteMaintenanceFormValues>;
  categories: readonly TransportExpenseCategory[];
  categoriesError: unknown;
  isFinanceOff: boolean;
  /** There is a cost and finance is not known to be off. */
  asksFinance: boolean;
}

/** What the work cost, and what finance needs to record it. With finance off the cost is only kept
 * here, and the form says so. */
export function MaintenanceCostFields({
  form,
  categories,
  categoriesError,
  isFinanceOff,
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
      {isFinanceOff && hasCost(form.watch("cost")) && (
        <Alert variant="info" appearance="light">
          {t("financeOff")}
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
