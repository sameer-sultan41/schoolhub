"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services } from "@/services";
import {
  INTERVIEW_RECOMMENDATIONS,
  INTERVIEW_REMARKS_MAX,
} from "@/services/modules/admissions/interviews/interviews-constant";
import { buildRecordResultInput } from "@/services/modules/admissions/interviews/interviews-helper";
import {
  createRecordResultSchema,
  type RecordResultValues,
} from "@/services/modules/admissions/interviews/interviews.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface RecordResultDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  interviewId: string;
  applicantName: string;
}

/** Records how an interview went: completed (a score and a recommendation are required) or the
 * applicant did not show. Mounted only while open. */
export function RecordResultDialog({
  open,
  onOpenChange,
  interviewId,
  applicantName,
}: RecordResultDialogProps) {
  const t = useTranslations("admissions.interviews");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const schema = useMemo(() => createRecordResultSchema(messages), [messages]);
  const form = useForm<RecordResultValues>({
    resolver: zodResolver(schema),
    defaultValues: { status: "completed", score: "", recommendation: "", remarks: "" },
  });
  const status = useWatch({ control: form.control, name: "status" });
  const statusOptions = useMemo(
    () => [
      { id: "completed", name: t("record.completed") },
      { id: "no_show", name: t("record.noShow") },
    ],
    [t],
  );
  const recommendationOptions = useMemo(
    () => INTERVIEW_RECOMMENDATIONS.map((id) => ({ id, name: t(`recommendations.${id}`) })),
    [t],
  );

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: RecordResultValues) =>
      Services.interviews.recordInterviewResult(interviewId, buildRecordResultInput(values)),
    knownFields: ["status", "score", "recommendation", "remarks"],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("record.done"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("record.title", { name: applicantName })}
      description={t("record.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("record.submitting")}
      submitLabel={t("record.submit")}
    >
      <FormSelectField
        form={form}
        name="status"
        label={t("record.outcome")}
        placeholder={t("record.outcome")}
        options={statusOptions}
      />
      {status === "completed" && (
        <>
          <FormTextField form={form} name="score" label={t("record.score")} />
          <FormSelectField
            form={form}
            name="recommendation"
            label={t("record.recommendation")}
            placeholder={t("record.selectRecommendation")}
            options={recommendationOptions}
          />
        </>
      )}
      <FormTextField
        form={form}
        name="remarks"
        label={t("record.remarks")}
        maxLength={INTERVIEW_REMARKS_MAX}
      />
    </FormDialogLayout>
  );
}
