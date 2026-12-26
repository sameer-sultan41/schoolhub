"use client";

import { useCallback, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useDefaultDate } from "@/features/inventory/shared/use-default-date";
import { useFreshForm } from "@/features/inventory/shared/use-fresh-form";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useSchoolToday } from "@/hooks/use-school-today";
import { Services, type AssetMaintenanceRecord } from "@/services";
import { COMPLETE_ERROR_FIELDS } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import {
  buildCompleteInput,
  hasCost,
  recordToCompleteFormValues,
} from "@/services/modules/inventory/asset-maintenance/asset-maintenance-helper";
import {
  createCompleteFormSchema,
  type CompleteFormValues,
} from "@/services/modules/inventory/asset-maintenance/asset-maintenance.schema";
import { CostFields } from "./cost-fields";
import { useCostCategory } from "./use-cost-category";
import { useInvalidateMaintenance } from "./use-invalidate-maintenance";

export interface CompleteMaintenanceDialogProps {
  record: AssetMaintenanceRecord;
  onOpenChange: (open: boolean) => void;
}

/** The message for how the cost was handled. */
function doneKey(saved: AssetMaintenanceRecord) {
  if (!hasCost(saved.cost)) return "complete.done";
  return saved.expense_id === null ? "complete.doneCostKept" : "complete.doneCostSent";
}

/**
 * Finishes the work with its date and cost. The cost becomes an expense in finance; with finance
 * off it stays on the record, and the message says so.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function CompleteMaintenanceDialog({
  record,
  onOpenChange,
}: CompleteMaintenanceDialogProps) {
  const t = useTranslations("inventory.maintenance");
  const tForm = useTranslations("inventory.form");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateMaintenance();
  const today = useSchoolToday();
  const { canPick, defaultCategory } = useCostCategory();
  // Without a list to pick from, the server alone says whether a category is missing.
  const needsCategory = canPick && defaultCategory === "none";

  const schema = useMemo(
    () =>
      createCompleteFormSchema(
        {
          amountInvalid: tForm("amountInvalid"),
          dateInvalid: tForm("dateInvalid"),
          future: tForm("future"),
          nextDueTooEarly: t("form.nextDueTooEarly"),
          categoryRequired: t("complete.categoryRequired"),
        },
        { today, needsCategory },
      ),
    [t, tForm, today, needsCategory],
  );
  const toValues = useCallback(
    (from: AssetMaintenanceRecord) => recordToCompleteFormValues(from, today),
    [today],
  );
  const form = useForm<CompleteFormValues>({
    resolver: zodResolver(schema),
    defaultValues: toValues(record),
  });
  useFreshForm({ form, record, toValues });
  useDefaultDate(form, "performed_on", today);
  const { defaultValues } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CompleteFormValues) =>
      Services.assetMaintenance.completeMaintenance(
        record.id,
        // Against what the form started from, so another user's edit since is not undone.
        buildCompleteInput(values, { ...toValues(record), ...defaultValues }),
      ),
    knownFields: COMPLETE_ERROR_FIELDS.filter(
      (field) => canPick || field !== "expense_category_id",
    ),
    onSuccess: (saved) => {
      invalidate();
      toast.success(t(doneKey(saved), { tag: saved.asset_tag }));
    },
    close: () => {
      onOpenChange(false);
    },
    // The record may have moved on since it was read, so what is offered for it is read again.
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("complete.title", { tag: record.asset_tag })}
      description={t("complete.intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("actions.complete")}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField form={form} name="performed_on" type="date" label={t("form.performedOn")} />
        <FormTextField form={form} name="next_due_on" type="date" label={t("form.nextDueOn")} />
      </div>
      <CostFields
        form={form}
        savedCategoryId={record.expense_category_id ?? null}
        keepsSavedCategory
      />
    </FormDialogLayout>
  );
}
