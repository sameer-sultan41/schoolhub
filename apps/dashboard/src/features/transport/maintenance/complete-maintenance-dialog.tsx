"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { todayIsoDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type MaintenanceRecord, type TransportExpenseCategories } from "@/services";
import { EXPENSES_QUERY_MODULE } from "@/services/modules/expenses/expenses-constant";
import {
  COMPLETE_MAINTENANCE_ERROR_FIELDS,
  MAINTENANCE_CATEGORIES_RESOURCE,
  MAINTENANCE_FINANCE_ERROR_FIELDS,
  ODOMETER_KM_MAX,
} from "@/services/modules/transport/maintenance/maintenance-constant";
import {
  buildCompleteInput,
  completeMaintenanceDefaults,
  hasCost,
  isCostUnsent,
} from "@/services/modules/transport/maintenance/maintenance-helper";
import {
  createCompleteMaintenanceSchema,
  type CompleteMaintenanceFormValues,
} from "@/services/modules/transport/maintenance/maintenance.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { MaintenanceCostFields, type MaintenanceCostNotice } from "./maintenance-cost-fields";
import type { MaintenanceDialogProps } from "./maintenance-dialogs";

/** Why finance can't take a cost: it is off, or it has no category, and then refuses every cost. */
function costNotice(offered: TransportExpenseCategories | undefined): MaintenanceCostNotice | null {
  if (offered?.financeEnabled === false) return "financeOff";
  return offered?.categories.length === 0 ? "noCategory" : null;
}

/**
 * Records the work done and sends its cost to finance, once: the `Idempotency-Key` is kept until
 * the server accepts or the form changes, so a retry never files the cost twice. Finance's fields
 * are asked only while finance can take the cost. Mounted only while open.
 */
export function CompleteMaintenanceDialog({ onOpenChange, job }: MaintenanceDialogProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const invalidateExpenses = useInvalidateModule(EXPENSES_QUERY_MODULE);
  const name = job.vehicle_registration_no;

  const schema = useMemo(
    () =>
      createCompleteMaintenanceSchema({
        dateInvalid: t("form.dateInvalid"),
        amountInvalid: t("form.amountInvalid"),
        odometerInvalid: t("maintenance.odometerInvalid", { max: ODOMETER_KM_MAX }),
      }),
    [t],
  );
  const form = useForm<CompleteMaintenanceFormValues>({
    resolver: zodResolver(schema),
    defaultValues: completeMaintenanceDefaults(job, todayIsoDate()),
  });
  const idempotencyKey = useIdempotencyKey(form);

  const categories = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, MAINTENANCE_CATEGORIES_RESOURCE),
    queryFn: () => Services.vehicleMaintenance.fetchMaintenanceExpenseCategories(),
    // Submit can be blocked until finance adds a category, often in another tab.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const withCost = hasCost(form.watch("cost"));
  const notice = withCost ? costNotice(categories.data) : null;
  const asksFinance = withCost && notice === null;

  function announce(done: MaintenanceRecord) {
    if (isCostUnsent(done)) toast.warning(t("maintenance.completedNotSent", { name }));
    else if (done.expense_id) toast.success(t("maintenance.completedSent", { name }));
    else toast.success(t("maintenance.completed", { name }));
  }

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CompleteMaintenanceFormValues) =>
      Services.vehicleMaintenance.completeMaintenance(
        job.id,
        buildCompleteInput(values, { asksFinance }),
        idempotencyKey.current(),
      ),
    knownFields: () =>
      asksFinance
        ? [...COMPLETE_MAINTENANCE_ERROR_FIELDS, ...MAINTENANCE_FINANCE_ERROR_FIELDS]
        : COMPLETE_MAINTENANCE_ERROR_FIELDS,
    onSuccess: (done) => {
      idempotencyKey.clear();
      invalidate();
      if (done.expense_id) invalidateExpenses();
      announce(done);
      onOpenChange(false);
    },
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("maintenance.completeTitle", { name })}
      description={t("maintenance.completeDescription")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("maintenance.complete")}
      submitDisabled={notice === "noCategory"}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="performed_on"
          type="date"
          label={t("maintenance.performedOn")}
        />
        <FormTextField
          form={form}
          name="odometer_km"
          inputMode="numeric"
          label={t("maintenance.odometer")}
        />
        <FormTextField
          form={form}
          name="down_from"
          type="date"
          label={t("maintenance.downFrom")}
          description={t("maintenance.downFromHint")}
        />
        <FormTextField
          form={form}
          name="down_until"
          type="date"
          label={t("maintenance.downUntil")}
          description={t("maintenance.downUntilHint")}
        />
      </div>
      <MaintenanceCostFields
        form={form}
        categories={categories.data?.categories ?? []}
        categoriesError={categories.error}
        notice={notice}
        asksFinance={asksFinance}
      />
    </FormDialogLayout>
  );
}
