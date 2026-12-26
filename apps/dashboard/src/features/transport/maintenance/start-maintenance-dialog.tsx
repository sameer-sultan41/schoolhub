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
import { todayIsoDate } from "@/lib/helpers";
import { Services } from "@/services";
import { START_MAINTENANCE_ERROR_FIELDS } from "@/services/modules/transport/maintenance/maintenance-constant";
import {
  createStartMaintenanceSchema,
  type StartMaintenanceFormValues,
} from "@/services/modules/transport/maintenance/maintenance.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import type { MaintenanceDialogProps } from "./maintenance-dialogs";

/** Takes the vehicle off the road and starts the work. Mounted only while open. */
export function StartMaintenanceDialog({ onOpenChange, job }: MaintenanceDialogProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const name = job.vehicle_registration_no;

  const schema = useMemo(
    () => createStartMaintenanceSchema({ dateInvalid: t("form.dateInvalid") }),
    [t],
  );
  const form = useForm<StartMaintenanceFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { down_from: todayIsoDate() },
  });
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: StartMaintenanceFormValues) =>
      Services.vehicleMaintenance.startMaintenance(job.id, values.down_from),
    knownFields: START_MAINTENANCE_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("maintenance.started", { name }));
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
      title={t("maintenance.startTitle", { name })}
      description={t("maintenance.startDescription")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("maintenance.start")}
    >
      <FormTextField form={form} name="down_from" type="date" label={t("maintenance.downFrom")} />
    </FormDialogLayout>
  );
}
