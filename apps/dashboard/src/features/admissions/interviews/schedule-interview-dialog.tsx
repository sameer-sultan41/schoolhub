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
import { Services } from "@/services";
import {
  INTERVIEW_DEFAULT_DURATION,
  INTERVIEW_MODES,
} from "@/services/modules/admissions/interviews/interviews-constant";
import { buildScheduleInput } from "@/services/modules/admissions/interviews/interviews-helper";
import {
  createScheduleInterviewSchema,
  type ScheduleInterviewValues,
} from "@/services/modules/admissions/interviews/interviews.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { useBookableApplications, useInterviewerOptions } from "./use-interview-options";

export interface ScheduleInterviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Books an interview for an application under review. Mounted only while open. */
export function ScheduleInterviewDialog({ open, onOpenChange }: ScheduleInterviewDialogProps) {
  const t = useTranslations("admissions.interviews");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const schema = useMemo(() => createScheduleInterviewSchema(messages), [messages]);
  const form = useForm<ScheduleInterviewValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      application_id: "",
      interviewer_id: "",
      scheduled_at: "",
      duration_minutes: INTERVIEW_DEFAULT_DURATION,
      mode: "in_person",
      location: "",
    },
  });
  const applications = useBookableApplications();
  const interviewers = useInterviewerOptions();
  const modeOptions = useMemo(
    () => INTERVIEW_MODES.map((id) => ({ id, name: t(`modes.${id}`) })),
    [t],
  );

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: ScheduleInterviewValues) =>
      Services.interviews.scheduleInterview(buildScheduleInput(values)),
    knownFields: [
      "application_id",
      "interviewer_id",
      "scheduled_at",
      "duration_minutes",
      "mode",
      "location",
    ],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("scheduleDialog.done"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("scheduleDialog.title")}
      description={t("scheduleDialog.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("scheduleDialog.submitting")}
      submitLabel={t("scheduleDialog.submit")}
    >
      <FormSelectField
        form={form}
        name="application_id"
        label={t("scheduleDialog.application")}
        placeholder={t("scheduleDialog.selectApplication")}
        options={applications.data ?? []}
      />
      <FormSelectField
        form={form}
        name="interviewer_id"
        label={t("scheduleDialog.interviewer")}
        placeholder={t("scheduleDialog.selectInterviewer")}
        options={interviewers.data ?? []}
      />
      <FormTextField
        form={form}
        name="scheduled_at"
        type="datetime-local"
        label={t("scheduleDialog.when")}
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
