"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services } from "@/services";
import {
  CORRECT_ODOMETER_ERROR_FIELDS,
  ODOMETER_KM_MAX,
} from "@/services/modules/transport/maintenance/maintenance-constant";
import {
  createCorrectOdometerSchema,
  type CorrectOdometerFormValues,
} from "@/services/modules/transport/maintenance/maintenance.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import type { MaintenanceDialogProps } from "./maintenance-dialogs";

/** Fixes a mistyped reading: the one thing on completed work that can change. Mounted only while
 * open. */
export function CorrectOdometerDialog({ onOpenChange, job }: MaintenanceDialogProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const name = job.vehicle_registration_no;

  const schema = useMemo(
    () =>
      createCorrectOdometerSchema({
        odometerInvalid: t("maintenance.odometerInvalid", { max: ODOMETER_KM_MAX }),
      }),
    [t],
  );
  const form = useForm<CorrectOdometerFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { odometer_km: job.odometer_km === null ? "" : String(job.odometer_km) },
  });
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CorrectOdometerFormValues) =>
      Services.vehicleMaintenance.correctOdometer(job.id, Number(values.odometer_km)),
    knownFields: CORRECT_ODOMETER_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("maintenance.odometerCorrected", { name }));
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
      title={t("maintenance.correctTitle", { name })}
      description={t("maintenance.correctDescription")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      <FormTextField
        form={form}
        name="odometer_km"
        inputMode="numeric"
        label={t("maintenance.odometer")}
      />
    </FormDialogLayout>
  );
}
