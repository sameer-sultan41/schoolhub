"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type InterviewRow } from "@/services";
import { INTERVIEW_MODES } from "@/services/modules/admissions/interviews/interviews-constant";
import { buildRescheduleInput } from "@/services/modules/admissions/interviews/interviews-helper";
import {
  createRescheduleInterviewSchema,
  type RescheduleInterviewValues,
} from "@/services/modules/admissions/interviews/interviews.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { useInterviewerOptions } from "./use-interview-options";

export interface RescheduleInterviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  interview: InterviewRow;
}

/** Moves a scheduled interview to a new time (the old one is kept as `rescheduled`). The
 * interviewer is kept unless another is picked. Mounted only while open. */
export function RescheduleInterviewDialog({
  open,
  onOpenChange,
  interview,
}: RescheduleInterviewDialogProps) {
  const t = useTranslations("admissions.interviews");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const schema = useMemo(() => createRescheduleInterviewSchema(messages), [messages]);
  const form = useForm<RescheduleInterviewValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      scheduled_at: "",
      interviewer_id: "",
      duration_minutes: String(interview.duration_minutes),
      mode: interview.mode,
      location: interview.location,
    },
  });
  const interviewers = useInterviewerOptions();
  const modeOptions = useMemo(
    () => INTERVIEW_MODES.map((id) => ({ id, name: t(`modes.${id}`) })),
    [t],
  );

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: RescheduleInterviewValues) =>
      Services.interviews.rescheduleInterview(interview.id, buildRescheduleInput(values)),
    knownFields: ["scheduled_at", "interviewer_id", "duration_minutes", "mode", "location"],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("rescheduleDialog.done"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("rescheduleDialog.title")}
      description={t("rescheduleDialog.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("rescheduleDialog.submitting")}
      submitLabel={t("rescheduleDialog.submit")}
    >
      <FormTextField
        form={form}
        name="scheduled_at"
        type="datetime-local"
        label={t("scheduleDialog.when")}
      />
      <FormSelectField
        form={form}
        name="interviewer_id"
        label={t("scheduleDialog.interviewer")}
        placeholder={t("rescheduleDialog.keepInterviewer")}
        emptyOption={{ value: "keep", label: t("rescheduleDialog.keepInterviewer") }}
        options={interviewers.data ?? []}
      />
      <FormTextField form={form} name="duration_minutes" label={t("scheduleDialog.duration")} />
      <FormSelectField
        form={form}
        name="mode"
        label={t("scheduleDialog.mode")}
        placeholder={t("scheduleDialog.mode")}
        options={modeOptions}
      />
      <FormTextField form={form} name="location" label={t("scheduleDialog.location")} />
    </FormDialogLayout>
  );
}
