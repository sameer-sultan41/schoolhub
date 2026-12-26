"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { formatDate, todayIsoDate } from "@/lib/helpers";
import { Services, type AssignmentRecord } from "@/services";
import { defaultLastDay } from "@/services/modules/transport/assignments/assignments-helper";
import {
  createEndRideSchema,
  type EndRideFormValues,
} from "@/services/modules/transport/assignments/assignments.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

export interface EndRideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ride: AssignmentRecord;
  /** The last day of the ride's session, when known. */
  sessionEnd: string | undefined;
}

/** Sets a ride's last day, or brings an ended one's forward. Mounted only while open. */
export function EndRideDialog({ open, onOpenChange, ride, sessionEnd }: EndRideDialogProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const name = ride.student_name;

  const schema = useMemo(() => createEndRideSchema({ dateInvalid: t("form.dateInvalid") }), [t]);
  const form = useForm<EndRideFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { end_date: defaultLastDay(ride, todayIsoDate(), sessionEnd) },
  });
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: EndRideFormValues) =>
      Services.transportAssignments.endAssignment(ride.id, values.end_date),
    knownFields: ["end_date"],
    onSuccess: (_ended, { end_date: day }) => {
      invalidate();
      toast.success(t("endRide.done", { name, date: formatDate(day, locale) }));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
    // Someone else may have ended or deleted it: the list is out of date.
    onError: invalidate,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("endRide.title", { name })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("endRide.submit")}
    >
      <Alert variant="warning" appearance="light">
        {t("endRide.noCredit")}
      </Alert>
      <FormTextField
        form={form}
        name="end_date"
        type="date"
        label={t("endRide.lastDay")}
        description={t("endRide.lastDayHint")}
      />
    </FormDialogLayout>
  );
}
