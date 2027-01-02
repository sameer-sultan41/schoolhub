"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useHasFixedDates } from "@/features/reporting/shared/use-has-fixed-dates";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useOpenerFocus } from "@/hooks/use-opener-focus";
import { rekeyFieldErrors } from "@/lib/error-message";
import { Services, type ReportScheduleRecord, type SavedReportRecord } from "@/services";
import { SCHEDULE_ERROR_FIELDS } from "@/services/modules/reporting/schedules/schedules-constant";
import {
  buildScheduleInput,
  buildScheduleUpdate,
  defaultScheduleFormValues,
  recordToScheduleFormValues,
  scheduleErrorField,
} from "@/services/modules/reporting/schedules/schedules-helper";
import {
  createScheduleFormSchema,
  type ScheduleFormValues,
} from "@/services/modules/reporting/schedules/schedules.schema";
import { isEmptyUpdate, SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";
import { RecipientsField } from "./recipients-field";
import { ScheduleFormFields } from "./schedule-form-fields";

export type ScheduleFormDialogProps = { onClose: () => void } & (
  | { savedReport: SavedReportRecord; onScheduled?: () => void; schedule?: undefined }
  // The record as it was on opening: an edit sends what differs from it.
  | { schedule: ReportScheduleRecord; onScheduled?: undefined; savedReport?: undefined }
);

/** Schedules the viewer's own saved report, or changes a schedule of theirs. Mounted only while
 * open, so every open is a fresh form. */
export function ScheduleFormDialog({
  savedReport,
  schedule,
  onScheduled,
  onClose,
}: ScheduleFormDialogProps) {
  const t = useTranslations("reporting.schedules");
  const tSaved = useTranslations("reporting.saved");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(SAVED_REPORTING_QUERY_MODULE);
  const restoreFocus = useOpenerFocus();
  const name = schedule ? schedule.saved_report_name : savedReport.name;
  const reportKey = schedule ? schedule.report_key : savedReport.report_key;
  const hasFixedDates = useHasFixedDates(reportKey, savedReport?.config);

  const schema = useMemo(
    () =>
      createScheduleFormSchema({
        required: tCommon("requiredField"),
        quarterHour: t("form.quarterHour"),
        recipients: t("form.recipientsRequired"),
      }),
    [t, tCommon],
  );
  const form = useForm<ScheduleFormValues>({
    resolver: zodResolver(schema),
    defaultValues: schedule ? recordToScheduleFormValues(schedule) : defaultScheduleFormValues(),
  });
  const { isDirty } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: ScheduleFormValues) => {
      try {
        if (!schedule) {
          return await Services.reportSchedules.createSchedule(
            buildScheduleInput(values, savedReport.id),
          );
        }
        const update = buildScheduleUpdate(values, schedule);
        if (isEmptyUpdate(update)) return null;
        return await Services.reportSchedules.updateSchedule(schedule.id, update);
      } catch (error) {
        throw rekeyFieldErrors(error, scheduleErrorField);
      }
    },
    networkMode: "always",
    knownFields: SCHEDULE_ERROR_FIELDS,
    onSuccess: (saved) => {
      if (saved === null) return;
      onScheduled?.();
      invalidate();
      toast.success(t(schedule ? "form.updated" : "form.created"));
    },
    close: onClose,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t(schedule ? "form.editTitle" : "form.createTitle", { name })}
      description={t("form.ownRows")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      holdOpenWhilePending
      submittingLabel={tCommon("saving")}
      submitDisabled={schedule !== undefined && !isDirty}
      onCloseFocus={restoreFocus}
    >
      {hasFixedDates && (
        <p className="text-sm text-muted-foreground">{tSaved("form.fixedDates")}</p>
      )}
      <ScheduleFormFields form={form} reportKey={reportKey} schedule={schedule} />
      <RecipientsField form={form} />
    </FormDialogLayout>
  );
}
