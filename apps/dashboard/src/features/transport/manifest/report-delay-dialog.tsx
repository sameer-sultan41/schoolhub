"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { DELAY_REASON_KEYS, ROUTE_SHIFT_KEYS } from "@/features/transport/shared/transport-labels";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type RouteDelayReason, type RouteRecord, type TripShift } from "@/services";
import {
  DELAY_MINUTES_MAX,
  DELAY_MINUTES_MIN,
  DELAY_REASONS,
  REPORT_DELAY_ERROR_FIELDS,
} from "@/services/modules/transport/routes/routes-constant";
import { tripsOf } from "@/services/modules/transport/routes/routes-helper";
import {
  createReportDelaySchema,
  type ReportDelayFormValues,
} from "@/services/modules/transport/routes/routes.schema";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

export interface ReportDelayDialogProps {
  route: RouteRecord;
  /** The run on screen, picked to start with. */
  shift: TripShift;
  onOpenChange: (open: boolean) => void;
}

/**
 * Tells the families of today's riders that a run is late. The `Idempotency-Key` is kept until the
 * server accepts or the form changes, so a second tap or a retry sends no second message. Mounted
 * only while open.
 */
export function ReportDelayDialog({ route, shift, onOpenChange }: ReportDelayDialogProps) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createReportDelaySchema({
        minutesInvalid: t("delay.minutesInvalid", {
          min: DELAY_MINUTES_MIN,
          max: DELAY_MINUTES_MAX,
        }),
        reasonRequired: t("delay.reasonRequired"),
      }),
    [t],
  );
  const form = useForm<ReportDelayFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { shift, minutes: "", reason: "" },
  });
  const idempotencyKey = useIdempotencyKey(form);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: ReportDelayFormValues) =>
      Services.transportRoutes.reportDelay(
        route.id,
        {
          shift: values.shift,
          minutes: Number(values.minutes),
          reason: values.reason as RouteDelayReason,
        },
        idempotencyKey.current(),
      ),
    knownFields: REPORT_DELAY_ERROR_FIELDS,
    onSuccess: ({ riders }) => {
      idempotencyKey.clear();
      invalidate();
      if (riders === 0) toast.warning(t("delay.nobody"));
      else toast.success(t("delay.reported", { count: riders }));
      onOpenChange(false);
    },
    // A refusal means the route changed since it was read: inactive, or on another shift.
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("delay.title", { name: route.name })}
      description={t("delay.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("delay.sending")}
      submitLabel={t("delay.submit")}
    >
      <FormSelectField
        form={form}
        name="shift"
        label={t("delay.run")}
        placeholder={t("delay.run")}
        options={tripsOf(route).map((id) => ({ id, name: t(ROUTE_SHIFT_KEYS[id]) }))}
      />
      <FormTextField
        form={form}
        name="minutes"
        inputMode="numeric"
        label={t("delay.minutes")}
        description={t("delay.minutesHint", { min: DELAY_MINUTES_MIN, max: DELAY_MINUTES_MAX })}
      />
      <FormSelectField
        form={form}
        name="reason"
        label={t("delay.reason")}
        placeholder={t("delay.chooseReason")}
        options={DELAY_REASONS.map((id) => ({ id, name: t(DELAY_REASON_KEYS[id]) }))}
      />
    </FormDialogLayout>
  );
}
